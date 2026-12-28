//! Loopback-only Streamable HTTP transport with a bearer token.

use std::sync::Arc;

use axum::{
    Router,
    extract::{Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::Response,
};
use rmcp::transport::streamable_http_server::{
    StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
};
use tokio_util::sync::CancellationToken;

use crate::{host::Host, server::AeroMcp};

/// What the HTTP server needs besides the listener.
pub struct ServeConfig {
    /// Secret every request must present as `Authorization: Bearer <token>`.
    pub token: String,
    /// Offer only the tools that look and check, for an AI that gives advice.
    pub only_looking: bool,
}

fn same(a: &[u8], b: &[u8]) -> bool {
    // Constant-time comparison of equal-length secrets.
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

async fn require_token(State(token): State<Arc<String>>, req: Request, next: Next) -> Response {
    let ok = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|presented| same(presented.as_bytes(), token.as_bytes()));
    if ok {
        next.run(req).await
    } else {
        let mut response = Response::new(axum::body::Body::from("unauthorized"));
        *response.status_mut() = StatusCode::UNAUTHORIZED;
        response
    }
}

/// Serve MCP at `/mcp` on an already-bound loopback `listener` until `ct` is
/// cancelled. Host-header validation rejects non-loopback hosts and every
/// browser `Origin` is refused, so a web page cannot drive the editor.
pub async fn serve_http(
    host: Arc<dyn Host>,
    listener: tokio::net::TcpListener,
    config: ServeConfig,
    ct: CancellationToken,
) -> std::io::Result<()> {
    let service: StreamableHttpService<AeroMcp, LocalSessionManager> = StreamableHttpService::new(
        move || {
            Ok(if config.only_looking {
                AeroMcp::looking(host.clone())
            } else {
                AeroMcp::new(host.clone())
            })
        },
        Default::default(),
        StreamableHttpServerConfig::default()
            .enforce_origin_validation()
            .with_cancellation_token(ct.child_token()),
    );
    let router = Router::new()
        .nest_service("/mcp", service)
        .layer(middleware::from_fn_with_state(
            Arc::new(config.token),
            require_token,
        ));
    axum::serve(listener, router)
        .with_graceful_shutdown(async move { ct.cancelled_owned().await })
        .await
}
