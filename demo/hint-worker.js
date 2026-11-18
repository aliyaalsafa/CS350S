// Worker: computes a block of rows of the SimplePIR hint H = D·A (see protocol/simplepir.js).
// engine.js hands blocks of D's rows to a pool of these, so the Bay Area hint, about
// 5 billion multiply-adds, builds in parallel. A is sent once and kept.
import { computeHint } from '../protocol/simplepir.js';

let A;
onmessage = ({ data }) => {
  A = data.A ?? A;
  const H = computeHint({ ...data, A });
  postMessage(H, [H.buffer]);
};
