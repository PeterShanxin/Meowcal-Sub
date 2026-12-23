//! Stands in for `llama-server` in the first-setup drill. The file named by
//! `MEOWCAL_DRILL_ENGINE` selects its behavior: `exit` and `mute` never become
//! ready, `wrong` answers the sample badly, anything else works.
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

fn main() {
    let mode = std::env::var_os("MEOWCAL_DRILL_ENGINE")
        .and_then(|path| std::fs::read_to_string(path).ok())
        .unwrap_or_default();
    if mode == "exit" {
        std::process::exit(3);
    }
    let arguments: Vec<String> = std::env::args().collect();
    let port = arguments
        .windows(2)
        .find(|pair| pair[0] == "--port")
        .expect("Core passes --port")[1]
        .clone();
    // Linux has no job object: do not outlive a drill that killed Core.
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(60));
        std::process::exit(4);
    });
    let listener = TcpListener::bind(format!("127.0.0.1:{port}")).expect("engine port");
    for stream in listener.incoming().flatten() {
        let mode = mode.clone();
        std::thread::spawn(move || {
            let _ = answer(stream, &mode);
        });
    }
}

fn answer(stream: TcpStream, mode: &str) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request = String::new();
    reader.read_line(&mut request)?;
    let mut length = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? <= 2 {
            break;
        }
        if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = value.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let (status, reply) = if mode == "mute" {
        ("503 Service Unavailable", "{}".to_string())
    } else if request.starts_with("GET /health") {
        ("200 OK", "{}".to_string())
    } else {
        let key = String::from_utf8_lossy(&body).contains("钥匙");
        let text = match (mode, key) {
            ("wrong", _) => "scores tokens scores",
            (_, true) => "The keys are under the table.",
            _ => "Let's not mention the clock tower yet.",
        };
        (
            "200 OK",
            format!(
                r#"{{"choices":[{{"finish_reason":"stop","message":{{"role":"assistant","content":"{text}"}}}}]}}"#
            ),
        )
    };
    let mut stream = stream;
    write!(
        stream,
        "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
        reply.len()
    )?;
    stream.flush()
}
