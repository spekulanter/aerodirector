//! Files this program fetches from its own releases on GitHub: a new
//! installer and the videos of the openings. Each has to match the SHA-256
//! that is known for it before it gets its name.

use std::{
    io::{Read, Write},
    path::Path,
    time::Duration,
};

use sha2::{Digest, Sha256};

/// The addresses of everything that is published.
pub(crate) const FILES: &str = "https://github.com/spekulanter/aerodirector/releases/download/";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Trouble {
    Unreachable,
    /// It ended before its end.
    Broken,
    /// Another file than expected.
    Damaged,
    NoRoom,
    Stopped,
}

/// With `github` a file may be handed on to GitHub's own storage and nowhere
/// else; without it nothing is followed.
pub(crate) fn http(github: bool, most: Duration) -> Result<reqwest::blocking::Client, Trouble> {
    let onward = reqwest::redirect::Policy::custom(move |next| {
        let known = next.url().scheme() == "https"
            && next.url().host_str().is_some_and(|host| {
                host == "github.com"
                    || host == "api.github.com"
                    || host.ends_with(".githubusercontent.com")
            });
        if github && known && next.previous().len() < 6 {
            next.follow()
        } else {
            next.stop()
        }
    });
    reqwest::blocking::Client::builder()
        .user_agent("AeroDirector")
        .connect_timeout(Duration::from_secs(10))
        .timeout(most)
        .redirect(onward)
        .build()
        .map_err(|_| Trouble::Unreachable)
}

pub(crate) fn get(
    http: &reqwest::blocking::Client,
    url: &str,
) -> Result<reqwest::blocking::Response, Trouble> {
    http.get(url)
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|_| Trouble::Unreachable)
}

/// What a file has to be.
pub(crate) struct Expected<'a> {
    pub sum: &'a str,
    /// Nothing after this is read.
    pub most: u64,
}

/// Fetch `url` into `to`. `go_on` hears how much has come and may stop it.
pub(crate) fn save(
    http: &reqwest::blocking::Client,
    url: &str,
    to: &Path,
    expected: &Expected<'_>,
    go_on: impl FnMut(u64) -> bool,
) -> Result<(), Trouble> {
    store(get(http, url)?, to, expected, go_on)
}

/// Write what is read into `to`, through a file beside it that is gone when
/// anything is wrong.
pub(crate) fn store(
    from: impl Read,
    to: &Path,
    expected: &Expected<'_>,
    mut go_on: impl FnMut(u64) -> bool,
) -> Result<(), Trouble> {
    let part = to.with_extension("part");
    let ended = (|| {
        let mut from = from.take(expected.most);
        let mut file = std::fs::File::create(&part).map_err(|_| Trouble::NoRoom)?;
        let mut hash = Sha256::new();
        let mut piece = vec![0; 1 << 16];
        let mut all = 0_u64;
        loop {
            let n = from.read(&mut piece).map_err(|_| Trouble::Broken)?;
            if n == 0 {
                break;
            }
            file.write_all(&piece[..n]).map_err(|_| Trouble::NoRoom)?;
            hash.update(&piece[..n]);
            all += n as u64;
            if !go_on(all) {
                return Err(Trouble::Stopped);
            }
        }
        file.sync_all().map_err(|_| Trouble::NoRoom)?;
        drop(file);
        if !hex(&hash.finalize()).eq_ignore_ascii_case(expected.sum) {
            return Err(Trouble::Damaged);
        }
        std::fs::rename(&part, to).map_err(|_| Trouble::NoRoom)
    })();
    if ended.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    ended
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Serves `(path, status, body)` on this computer.
    pub(crate) fn serve(pages: Vec<(String, u16, Vec<u8>)>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut asked = [0; 2048];
                let n = stream.read(&mut asked).unwrap_or(0);
                let asked = String::from_utf8_lossy(&asked[..n]).into_owned();
                let path = asked.split(' ').nth(1).unwrap_or("").to_owned();
                let nothing = (path.clone(), 404, Vec::new());
                let (_, status, body) = pages.iter().find(|p| p.0 == path).unwrap_or(&nothing);
                let head = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(body);
            }
        });
        address
    }

    #[test]
    fn only_the_expected_file_gets_its_name() {
        let folder = std::env::temp_dir().join(format!("aero-download-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let body = b"a drone comes apart".to_vec();
        let sum = hex(&Sha256::digest(&body));
        let from = serve(vec![("/a".into(), 200, body.clone())]);
        let http = http(false, Duration::from_secs(5)).unwrap();
        let to = folder.join("a.mp4");
        let fetch = |page: &str, sum: &str, most: u64, go: bool| {
            let _ = std::fs::remove_file(&to);
            let url = format!("{from}/{page}");
            save(&http, &url, &to, &Expected { sum, most }, |_| go)
        };
        let nothing_left = || std::fs::read_dir(&folder).unwrap().count() == 0;

        assert_eq!(
            fetch("a", &"0".repeat(64), 1000, true),
            Err(Trouble::Damaged)
        );
        assert!(nothing_left());
        assert_eq!(fetch("a", &sum, 5, true), Err(Trouble::Damaged));
        assert!(nothing_left());
        assert_eq!(fetch("b", &sum, 1000, true), Err(Trouble::Unreachable));
        assert!(nothing_left());
        assert_eq!(fetch("a", &sum, 1000, false), Err(Trouble::Stopped));
        assert!(nothing_left());
        assert_eq!(fetch("a", &sum, 1000, true), Ok(()));
        assert_eq!(std::fs::read(&to).unwrap(), body);
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
