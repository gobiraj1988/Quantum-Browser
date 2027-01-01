'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { sanitize, guessName, fromDisposition, categoryOf } = require('../../src/main/downloads/filename')

test('names from a server can never leave the download folder', () => {
  for (const bad of ['../../evil.exe', '..\\..\\evil.exe', 'C:\\Windows\\x.dll', '/etc/passwd', 'a:b.txt']) {
    assert.doesNotMatch(sanitize(bad), /[\\/:]/)
    assert.doesNotMatch(sanitize(bad), /^\./)
  }
  assert.equal(sanitize('con.txt'), '_con.txt')
  assert.equal(sanitize('report.pdf. . '), 'report.pdf')
  assert.equal(sanitize('invoice\u202efdp.exe'), 'invoicefdp.exe')
  assert.equal(sanitize(''), 'download')
  assert.ok(sanitize('x'.repeat(400) + '.pdf').endsWith('.pdf'))
  assert.ok(sanitize('x'.repeat(400) + '.pdf').length <= 160)
})

test('reads Content-Disposition', () => {
  assert.equal(fromDisposition('attachment; filename="a b.pdf"'), 'a b.pdf')
  assert.equal(fromDisposition("attachment; filename=x.pdf; filename*=UTF-8''%E0%AE%A4%E0%AE%AE%E0%AE%BF%E0%AE%B4%E0%AF%8D.pdf"), 'தமிழ்.pdf')
  assert.equal(fromDisposition(Buffer.from('attachment; filename="தமிழ்.pdf"').toString('latin1')), 'தமிழ்.pdf')
  assert.equal(fromDisposition('inline'), null)
})

test('guesses a name and keeps a good extension', () => {
  assert.equal(guessName({ url: 'https://x.com/files/Plan%20A.pdf?dl=1' }), 'Plan A.pdf')
  assert.equal(guessName({ url: 'https://x.com/get?id=4', mime: 'application/pdf' }), 'get.pdf')
  assert.equal(guessName({ url: 'https://x.com/v.mp4', mime: 'application/octet-stream' }), 'v.mp4')
  assert.equal(categoryOf('a.MP4'), 'Video')
  assert.equal(categoryOf('a.unknown'), 'Other')
})
