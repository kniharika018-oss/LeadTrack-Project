// Classic (non-module) script so it runs even if a user opens index.html via file://
(function () {
  if (window.location.protocol !== 'file:') return;

  function showFileProtocolWarning() {
    var existing = document.getElementById('file-protocol-warning');
    if (existing) return;

    var banner = document.createElement('div');
    banner.id = 'file-protocol-warning';
    banner.setAttribute('role', 'alert');
    banner.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:9999;background:#FEF2F2;color:#7F1D1D;' +
      'border-bottom:2px solid #DC2626;padding:12px 16px;font-family:Segoe UI,Arial,sans-serif;' +
      'font-size:14px;line-height:1.45;text-align:center;box-shadow:0 4px 12px rgba(0,0,0,0.08);';
    banner.innerHTML =
      '<strong>Local server required:</strong> Browsers block ES Modules &amp; PWA features when opening HTML files directly (<code>file://</code>). ' +
      'Run <code>npm start</code> in this folder and open <code>http://localhost:3000</code> (or open the deployed HTTPS link).';
    document.body.prepend(banner);

    var loader = document.getElementById('boot-loader');
    if (loader) {
      var p = loader.querySelector('p');
      if (p) {
        p.textContent = 'Cannot run from file:// — start a local server (npm start) and open http://localhost:3000.';
      }
    }
  }

  if (document.body) showFileProtocolWarning();
  else document.addEventListener('DOMContentLoaded', showFileProtocolWarning);
})();
