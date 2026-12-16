// ServiceForge parse benchmark candidate: parse `systemctl list-units`
// lines from stdin, print "count failed checksum". Owner: A.R.J.
// Measurement only; see docs/RUST_ASSESSMENT.md for the ship decision.
use std::io::{self, Read};

fn main() {
    let mut text = String::new();
    io::stdin().read_to_string(&mut text).expect("read stdin");
    let mut count: u64 = 0;
    let mut failed: u64 = 0;
    let mut checksum: u64 = 0;
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        let unit = match parts.next() { Some(u) => u, None => continue };
        let _load = parts.next();
        let active = parts.next().unwrap_or("");
        if !unit.contains('.') { continue; }
        count += 1;
        if active == "failed" { failed += 1; }
        for b in unit.bytes() { checksum = checksum.wrapping_mul(31).wrapping_add(b as u64); }
    }
    println!("{} {} {}", count, failed, checksum);
}
