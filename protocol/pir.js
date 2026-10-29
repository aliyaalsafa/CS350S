// Private information retrieval: the one cryptographic primitive the protocol uses.
//
// THIS IS A MOCK. It has the shape of a real single-server PIR scheme (client builds a
// query for index i, server answers it against the whole database, client decodes the
// answer) but no cryptography. Replace these three functions with a real scheme and
// keep their contract:
//
//   query.view    everything the server receives. Must reveal nothing about the index.
//   query.secret  client-only state (here, the index itself). The server must never read
//                 it; only answer() below does, and that is the line real PIR removes.

export function query(n, index) {
  return { secret: index, view: crypto.getRandomValues(new Uint8Array(n)) };
}

// Server side. A real scheme computes over every record so the work is independent of
// the index; the mock just reads the one asked for.
export function answer(records, q) {
  return structuredClone(records[q.secret]);
}

// Client side: recover the record from the server's response.
export function decode(q, response) {
  return response;
}

// Illustrative upload size: one 32-byte ciphertext per record.
export function queryBytes(n) {
  return n * 32;
}
