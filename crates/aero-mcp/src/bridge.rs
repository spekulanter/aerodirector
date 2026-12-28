//! MCP over stdin and stdout for clients that start a program themselves
//! (Claude Code, Codex, Claude Desktop). It passes every call on to the
//! running app, so the client needs neither a port nor a token.

use std::sync::Arc;

use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ClientConfig, ContentBlock,
        ListToolsResult, PaginatedRequestParams, ServerConfig,
    },
    service::RequestContext,
    transport::{
        StreamableHttpClientTransport, stdio,
        streamable_http_client::StreamableHttpClientTransportConfig,
    },
};

use tokio::io::{AsyncRead, AsyncWrite};

use crate::{
    AeroMcp, Host,
    server::{list, server_config},
};

/// Where the running app listens.
#[derive(Clone, Debug)]
pub struct AppAddress {
    pub url: String,
    pub token: String,
}

/// Finds the app, starting it when needed. The error is told to the AI, which
/// tells the person.
pub type FindApp = dyn Fn() -> Result<AppAddress, String> + Send + Sync;

#[derive(Clone)]
struct Bridge {
    find: Arc<FindApp>,
}

impl Bridge {
    async fn pass_on(&self, request: CallToolRequestParams) -> Result<CallToolResult, String> {
        let find = self.find.clone();
        let app = tokio::task::spawn_blocking(move || find())
            .await
            .map_err(|_| "could not look for AeroDirector".to_string())??;
        // A connection per call: it costs a few milliseconds here and there is
        // none to go stale when the person restarts the app.
        let transport = StreamableHttpClientTransport::from_config(
            StreamableHttpClientTransportConfig::with_uri(app.url).auth_header(app.token),
        );
        let client = ClientConfig::default()
            .serve(transport)
            .await
            .map_err(|_| "AeroDirector does not answer; it may still be starting".to_string())?;
        let answer = client.call_tool(request).await;
        let _ = client.cancel().await;
        answer.map_err(|e| {
            format!("the connection to AeroDirector broke; look at the project before you repeat a change ({e})")
        })
    }
}

impl ServerHandler for Bridge {
    fn get_info(&self) -> ServerConfig {
        server_config(false)
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(list(false))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        Ok(self
            .pass_on(request)
            .await
            .unwrap_or_else(|why| CallToolResult::error(vec![ContentBlock::text(why)]))
            .into())
    }
}

/// Serve on stdin and stdout until the client closes them.
pub async fn serve_bridge(find: Arc<FindApp>) -> Result<(), String> {
    bridge_between(find, stdio()).await
}

/// Serve on any pair of streams until the client closes them.
pub async fn bridge_between<R, W>(find: Arc<FindApp>, streams: (R, W)) -> Result<(), String>
where
    R: AsyncRead + Send + Sync + Unpin + 'static,
    W: AsyncWrite + Send + Sync + Unpin + 'static,
{
    serve_on(Bridge { find }, streams).await
}

/// Serve a project of this process, without the app.
pub async fn serve_stdio(host: Arc<dyn Host>) -> Result<(), String> {
    serve_on(AeroMcp::new(host), stdio()).await
}

async fn serve_on<S, R, W>(server: S, streams: (R, W)) -> Result<(), String>
where
    S: ServerHandler,
    R: AsyncRead + Send + Sync + Unpin + 'static,
    W: AsyncWrite + Send + Sync + Unpin + 'static,
{
    let running = server.serve(streams).await.map_err(|e| e.to_string())?;
    running
        .waiting()
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}
