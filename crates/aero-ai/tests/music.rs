//! The music client against a local stand-in server: request shape, key header,
//! error mapping.

use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
};

use aero_ai::music::{MAX_LENGTH_MS, MIN_LENGTH_MS, generate_music};

/// Serve one request with `status` and `body`; returns the raw request text.
fn serve_once(status: &str, body: Vec<u8>) -> (String, thread::JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let status = status.to_owned();
    let handle = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = stream.read(&mut buf).unwrap();
            request.extend_from_slice(&buf[..n]);
            let text = String::from_utf8_lossy(&request).to_string();
            if let Some(end) = text.find("\r\n\r\n") {
                let length = text
                    .lines()
                    .find_map(|l| {
                        l.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|v| v.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                if request.len() >= end + 4 + length {
                    break;
                }
            }
        }
        let head = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nContent-Type: audio/mpeg\r\nConnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(head.as_bytes()).unwrap();
        stream.write_all(&body).unwrap();
        String::from_utf8_lossy(&request).to_string()
    });
    (url, handle)
}

#[test]
fn sends_only_the_description_and_length_and_returns_the_audio() {
    let audio = vec![7u8; 5_000];
    let (url, server) = serve_once("200 OK", audio.clone());
    let got = generate_music(&url, " secret-key ", "calm aerial strings", 20_000).unwrap();
    assert_eq!(got, audio);
    let request = server.join().unwrap();
    let lower = request.to_ascii_lowercase();
    assert!(request.starts_with("POST /v1/music "));
    assert!(lower.contains("xi-api-key: secret-key"));
    assert!(request.contains("\"prompt\":\"calm aerial strings\""));
    assert!(request.contains("\"music_length_ms\":20000"));
    assert!(request.contains("\"force_instrumental\":true"));
}

#[test]
fn length_is_kept_inside_what_the_service_accepts() {
    for (asked, sent) in [(1_000, MIN_LENGTH_MS), (9_999_999, MAX_LENGTH_MS)] {
        let (url, server) = serve_once("200 OK", vec![1u8; 2_000]);
        generate_music(&url, "k", "x", asked).unwrap();
        let request = server.join().unwrap();
        assert!(
            request.contains(&format!("\"music_length_ms\":{sent}")),
            "{asked}"
        );
    }
}

#[test]
fn errors_are_explained_without_leaking_the_key() {
    let (url, server) = serve_once("401 Unauthorized", b"{}".to_vec());
    let err = generate_music(&url, "bad-key", "x", 10_000).unwrap_err();
    server.join().unwrap();
    assert!(err.contains("refused the API key"));
    assert!(!err.contains("bad-key"));

    let (url, server) = serve_once("429 Too Many Requests", b"{}".to_vec());
    assert!(
        generate_music(&url, "k", "x", 10_000)
            .unwrap_err()
            .contains("credits")
    );
    server.join().unwrap();

    // Nothing is sent without a key or a description.
    assert!(generate_music("http://127.0.0.1:1", " ", "x", 10_000).is_err());
    assert!(generate_music("http://127.0.0.1:1", "k", "  ", 10_000).is_err());
}
