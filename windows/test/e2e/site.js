'use strict'
const { makeBytes, startServer } = require('../helpers/file-server')

const MB = 1024 * 1024
const html = (title, body) => ({ body: Buffer.from(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`), type: 'text/html; charset=utf-8', ranges: false })

/** A small web site for the tests: links, ads, downloads of every kind and a page with a video file. */
async function testSite() {
  const files = { film: makeBytes(24 * MB, 7), report: makeBytes(3 * MB, 8), bill: makeBytes(70000, 9), made: Buffer.from('made in the page') }
  let once = 0
  const routes = {
    '/': html('Test shop', `<h1>Test shop</h1><p id="t">hello quantum world. quantum again.</p>
      <div class="adsbygoogle" style="height:90px">ad box</div>
      <a id="blank" href="/two" target="_blank">two</a> <a id="film" href="/files/film.iso">film</a> <a id="once" href="/once">once</a> <a id="same" href="/two">same</a>
      <a id="blob" download="made.txt">made</a><form id="post" method="post" action="/bill"><button id="send">bill</button></form><button id="pop">pop</button>
      <script>window.adRan=false;document.cookie='who=normal;path=/;max-age=9999';blob.href=URL.createObjectURL(new Blob(['made in the page']));pop.onclick=()=>window.open('/two');if(location.search)setTimeout(()=>{window.early=window.open('/two')},500)</script>
      <script src="http://ad.doubleclick.net:PORT/ad.js"></script>`),
    '/two': html('Second page', '<h1>Second page</h1><script>document.title = window.opener ? "Second page with opener" : "Second page"</script>'),
    '/article': html('Long article', '<nav>menu menu</nav><article><h1>About quantum</h1>' + '<p>This is a long paragraph about browsers and how they show pages to people. '.repeat(6) + '</p>'.repeat(1) + '<p>Another long paragraph with enough words to count as an article for the reader to keep. '.repeat(6) + '</p></article>'),
    '/video': html('My holiday', '<h1>Holiday</h1><video src="/media/holiday.mp4" controls autoplay muted width="400"></video>'),
    // Stand-ins for short videos that have just ended.
    '/clip1': html('Clip one', '<video></video><script>const v=document.querySelector("video");Object.defineProperty(v,"ended",{get:()=>true});Object.defineProperty(v,"duration",{get:()=>3})</script>'),
    '/clip2': html('Clip two', '<video></video>'),
    '/ad.js': { body: Buffer.from('window.adRan = true'), type: 'text/javascript' },
    '/files/film.iso': { body: files.film, etag: '"film"', bps: 600 * 1024, disposition: 'attachment; filename="film.iso"' },
    '/files/report.pdf': { body: files.report, etag: '"r"', type: 'application/pdf', disposition: "attachment; filename*=UTF-8''" + encodeURIComponent('தமிழ் report.pdf') },
    '/media/holiday.mp4': { body: files.report, etag: '"v"', type: 'video/mp4' },
    '/bill': { handler: (req, res) => {
      if (req.method !== 'POST') { res.writeHead(405); return res.end() }
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="bill.pdf"', 'content-length': files.bill.length }); res.end(files.bill)
    } },
    // Gives the file to the first request only, like a one-time link.
    '/once': { handler: (_q, res) => {
      if (once++) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html>This link was used</html>') }
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="once.zip"', 'content-length': files.bill.length }); res.end(files.bill)
    } },
  }
  const s = await startServer(routes)
  const port = new URL(s.url).port
  routes['/'].body = Buffer.from(routes['/'].body.toString().replaceAll('PORT', port))
  return { ...s, port, files, origin: `http://shop.test:${port}`, resetOnce: () => { once = 0 } }
}
module.exports = { testSite }
