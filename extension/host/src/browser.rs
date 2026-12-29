//! Native Messaging: each message is JSON after its length, a 32-bit integer in native byte order.

use crate::messages::Reply;
use std::io::{Error, ErrorKind, Read, Result, Stdout, Write};
use std::sync::{Mutex, PoisonError};

/// A 4096 × 1024 picture as Base64. Chrome itself allows 64 MiB.
const MAX_MESSAGE_BYTES: usize = 24 * 1024 * 1024;

/// The next message, or `None` once the browser closed the connection.
pub fn read(input: &mut impl Read) -> Result<Option<Vec<u8>>> {
    let mut length = [0; 4];
    match input.read_exact(&mut length) {
        Err(error) if error.kind() == ErrorKind::UnexpectedEof => return Ok(None),
        result => result?,
    }
    let length = u32::from_ne_bytes(length) as usize;
    if length > MAX_MESSAGE_BYTES {
        return Err(Error::new(ErrorKind::InvalidData, "Message is too long"));
    }
    let mut message = vec![0; length];
    input.read_exact(&mut message)?;
    Ok(Some(message))
}

pub struct Browser {
    output: Mutex<Stdout>,
}

impl Browser {
    pub fn new(output: Stdout) -> Self {
        Self {
            output: Mutex::new(output),
        }
    }

    pub fn send(&self, reply: &Reply) -> Result<()> {
        let mut output = self.output.lock().unwrap_or_else(PoisonError::into_inner);
        write(&mut *output, reply)
    }
}

fn write(output: &mut impl Write, reply: &Reply) -> Result<()> {
    let message = serde_json::to_vec(reply)?;
    let length = u32::try_from(message.len()).map_err(Error::other)?;
    output.write_all(&length.to_ne_bytes())?;
    output.write_all(&message)?;
    output.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_what_it_can_read() {
        let mut bytes = Vec::new();
        write(&mut bytes, &Reply::Error("engine-stopped".into())).unwrap();
        let mut input = bytes.as_slice();
        assert_eq!(
            read(&mut input).unwrap().unwrap(),
            br#"{"error":"engine-stopped"}"#
        );
        assert_eq!(read(&mut input).unwrap(), None);
    }

    #[test]
    fn refuses_a_message_that_is_too_long_before_reading_it() {
        let length = (MAX_MESSAGE_BYTES as u32 + 1).to_ne_bytes();
        assert!(read(&mut length.as_slice()).is_err());
    }

    #[test]
    fn refuses_a_message_that_was_cut_off() {
        let mut bytes = 10_u32.to_ne_bytes().to_vec();
        bytes.extend(b"{}");
        assert!(read(&mut bytes.as_slice()).is_err());
    }
}
