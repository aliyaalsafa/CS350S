// Optional handwritten headings, rendered offline by handwrite.py into hw/.
// Opt in with ?handwriting in the URL.
if (new URLSearchParams(location.search).has('handwriting')) {
  const manifest = await fetch('hw/manifest.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  for (const el of manifest ? document.querySelectorAll('[data-hw]') : []) {
    const text = el.textContent.trim(), parts = manifest[text];
    if (!parts) continue;
    el.classList.add('is-hw');
    el.setAttribute('aria-label', text);
    el.innerHTML = parts.map(p => `<img src="${p.src}" alt="" style="--w:${p.w};--h:${p.h};--b:${p.below}">`).join('');
  }
}
