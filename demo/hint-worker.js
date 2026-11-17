// Worker: computes a block of rows of the SimplePIR hint H = D·A (see protocol/simplepir.js).
// The page splits D's rows across several of these so the Bay Area hint, about 5 billion
// multiply-adds, builds in parallel without freezing the map.
import { computeHint } from '../protocol/simplepir.js';

onmessage = ({ data }) => {
  const H = computeHint(data);
  postMessage(H, [H.buffer]);
};
