use std::io::{self, Read, Write};

// Byte-level oracle for the P0 experiment. Message/schema validation belongs
// to the future Rust control reader, not this independent transport fixture.
const BODY: &[u8] = b"{\r\n\"text\":\"\xe4\xb8\xad\xf0\x9f\x8c\x8d\"\n}";

fn main() -> io::Result<()> {
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut header = [0; 4];
    input.read_exact(&mut header)?;
    assert_eq!(u32::from_be_bytes(header) as usize, BODY.len());
    let mut bytes = vec![0; BODY.len()];
    input.read_exact(&mut bytes)?;
    assert_eq!(bytes, BODY);
    assert_eq!(input.read(&mut [0])?, 0);

    for byte in header.into_iter().chain(BODY.iter().copied()) {
        output.write_all(&[byte])?;
        output.flush()?;
    }
    output.write_all(b"\x00\x00\x00\x02{}\x00\x00\x00\x03{}")?;
    output.flush()?;
    eprintln!("rust peer finished");
    Ok(())
}
