//! A loopback download server that fails on script.
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// How the server answers one request for a file. A route plays its steps in
/// order and repeats the last one.
#[derive(Clone, Debug)]
pub enum Reply {
    /// The file, or the requested range of it.
    File,
    /// The file, but the connection closes after this many body bytes.
    CutAfter(usize),
    /// The file at this many bytes every 100 ms.
    Trickle(usize),
    /// The file at full speed for the first number of bytes, then the second
    /// number every 100 ms.
    SlowsAfter(usize, usize),
    /// The file at 400 KiB/s with a silence from 2.2 to 3.9 seconds.
    Outage,
    /// The headers and this many bytes, then silence on an open connection.
    StallAfter(usize),
    /// The right size with the wrong content.
    Damaged,
    /// The whole file with 200, whatever range was requested.
    IgnoreRange,
    /// Like `IgnoreRange`, but the connection closes after this many bytes.
    CutWithoutRange(usize),
    /// 206 for a range that starts one byte later than requested.
    WrongOffset,
    /// 416 for any range; the whole file without one.
    RefuseRange,
    /// An accepted connection and no answer at all.
    Silent,
    Status(u16),
    /// 200 with a sign-in page. `sized` controls whether it declares a length.
    SignInPage {
        sized: bool,
    },
    /// 200 with bytes that are not the file, no declared length, and a
    /// chunked body that breaks off.
    UnsizedJunk,
    /// The start of the file in the same way, as from a proxy.
    UnsizedCut(usize),
    Redirect(String),
}

struct Route {
    body: Arc<Vec<u8>>,
    steps: Vec<Reply>,
    played: usize,
    ranges: Vec<Option<String>>,
}

#[derive(Clone)]
pub struct Server {
    address: String,
    routes: Arc<Mutex<HashMap<String, Route>>>,
}

impl Server {
    pub fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server = Self {
            address: format!("http://{}", listener.local_addr().unwrap()),
            routes: Arc::default(),
        };
        let accepting = server.clone();
        // The thread ends with the test process; no drill needs it to stop.
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let server = accepting.clone();
                std::thread::spawn(move || {
                    let _ = server.serve(stream);
                });
            }
        });
        server
    }

    pub fn route(&self, path: &str, body: &Arc<Vec<u8>>, steps: &[Reply]) -> String {
        self.routes.lock().unwrap().insert(
            path.into(),
            Route {
                body: Arc::clone(body),
                steps: steps.to_vec(),
                played: 0,
                ranges: Vec::new(),
            },
        );
        format!("{}{path}", self.address)
    }

    /// The `Range` of every download request, without Core's speed samples.
    pub fn ranges(&self, path: &str) -> Vec<Option<String>> {
        self.routes.lock().unwrap()[path].ranges.clone()
    }

    fn serve(&self, stream: TcpStream) -> std::io::Result<()> {
        let mut reader = BufReader::new(stream.try_clone()?);
        let mut line = String::new();
        reader.read_line(&mut line)?;
        let path = line.split(' ').nth(1).unwrap_or_default().to_owned();
        let mut range = None;
        loop {
            line.clear();
            if reader.read_line(&mut line)? <= 2 {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                range = Some(value.trim().to_owned());
            }
        }
        // A speed sample sees the next step but does not use it up.
        let sample = range.as_deref() == Some("0-524287");
        if sample {
            // Loopback answers so fast that a busy PC decides which source wins.
            std::thread::sleep(Duration::from_millis(200));
        }
        let (body, reply) = {
            let mut routes = self.routes.lock().unwrap();
            let route = routes.get_mut(&path).expect("a routed path");
            let mut reply = route.steps[route.played.min(route.steps.len() - 1)].clone();
            if sample && matches!(reply, Reply::Outage) {
                reply = Reply::File;
            }
            if !sample {
                route.played += 1;
                route.ranges.push(range.clone());
            }
            (Arc::clone(&route.body), reply)
        };
        respond(stream, &body, range.as_deref(), reply)
    }
}

fn trickle(stream: &mut TcpStream, content: &[u8], bytes: usize) -> std::io::Result<()> {
    stream.set_nodelay(true)?;
    for chunk in content.chunks(bytes) {
        stream.write_all(chunk)?;
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

fn respond(
    mut stream: TcpStream,
    body: &[u8],
    range: Option<&str>,
    reply: Reply,
) -> std::io::Result<()> {
    let (start, end) = match (&reply, range.and_then(|range| range.split_once('-'))) {
        (Reply::IgnoreRange | Reply::CutWithoutRange(_), _) | (_, None) => (0, body.len()),
        (_, Some((start, end))) => (
            start.parse().unwrap(),
            end.parse::<usize>()
                .map_or(body.len(), |end| (end + 1).min(body.len())),
        ),
    };
    let headers = |shift: usize| {
        let length = end - start;
        if range.is_some() && !matches!(reply, Reply::IgnoreRange | Reply::CutWithoutRange(_)) {
            format!(
                "206 Partial Content\r\ncontent-length: {length}\r\ncontent-range: bytes {}-{}/{}",
                start + shift,
                end - 1 + shift,
                body.len()
            )
        } else {
            format!("200 OK\r\ncontent-length: {length}")
        }
    };
    let mut head = |status: String| {
        write!(
            stream,
            "HTTP/1.1 {status}\r\naccept-ranges: bytes\r\nconnection: close\r\n\r\n"
        )
    };
    let content = &body[start..end];
    match reply {
        Reply::File | Reply::IgnoreRange => {
            head(headers(0))?;
            stream.write_all(content)?;
        }
        Reply::CutAfter(bytes) | Reply::CutWithoutRange(bytes) => {
            head(headers(0))?;
            stream.write_all(&content[..bytes.min(content.len())])?;
        }
        Reply::Trickle(bytes) => {
            head(headers(0))?;
            trickle(&mut stream, content, bytes)?;
        }
        Reply::SlowsAfter(bytes, pace) => {
            head(headers(0))?;
            let (fast, slow) = content.split_at(bytes.min(content.len()));
            stream.write_all(fast)?;
            trickle(&mut stream, slow, pace)?;
        }
        Reply::Outage => {
            head(headers(0))?;
            let (before, after) = content.split_at((22 * 40 * 1024).min(content.len()));
            trickle(&mut stream, before, 40 * 1024)?;
            std::thread::sleep(Duration::from_millis(1700));
            trickle(&mut stream, after, 40 * 1024)?;
        }
        Reply::StallAfter(bytes) => {
            head(headers(0))?;
            stream.write_all(&content[..bytes.min(content.len())])?;
            stream.flush()?;
            std::thread::sleep(Duration::from_secs(20));
        }
        Reply::Damaged => {
            head(headers(0))?;
            stream.write_all(&vec![b'!'; content.len()])?;
        }
        Reply::WrongOffset => {
            head(headers(1))?;
            stream.write_all(content)?;
        }
        Reply::RefuseRange => {
            if range.is_some() {
                head("416 Range Not Satisfiable\r\ncontent-length: 0".into())?;
            } else {
                head(headers(0))?;
                stream.write_all(content)?;
            }
        }
        Reply::Silent => std::thread::sleep(Duration::from_secs(20)),
        Reply::Status(code) => head(format!("{code} Scripted\r\ncontent-length: 0"))?,
        Reply::SignInPage { sized } => {
            let page = "<!doctype html><title>Sign in to this network</title>";
            let length = if sized {
                format!("\r\ncontent-length: {}", page.len())
            } else {
                String::new()
            };
            head(format!(
                "200 OK\r\ncontent-type: text/html; charset=utf-8{length}"
            ))?;
            stream.write_all(page.as_bytes())?;
        }
        Reply::UnsizedJunk | Reply::UnsizedCut(_) => {
            head(
                "200 OK\r\ncontent-type: application/octet-stream\r\ntransfer-encoding: chunked"
                    .into(),
            )?;
            let sent = match reply {
                Reply::UnsizedCut(bytes) => &content[..bytes],
                _ => &[b'!'; 40_000],
            };
            write!(stream, "{:x}\r\n", sent.len())?;
            stream.write_all(sent)?;
            write!(stream, "\r\nffff\r\n")?;
        }
        Reply::Redirect(location) => head(format!(
            "302 Found\r\nlocation: {location}\r\ncontent-length: 0"
        ))?,
    }
    stream.flush()?;
    let _ = stream.shutdown(Shutdown::Write);
    Ok(())
}
