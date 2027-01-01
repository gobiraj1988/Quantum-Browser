'use strict'
const q = window.quantum
$('#do').onclick = () => q.call('note-button')
q.on('note', (d) => {
  $('#text').textContent = d.text
  $('#do').hidden = !d.button
  $('#do').textContent = d.button || ''
  const r = $('#note').getBoundingClientRect()
  q.call('note-size', Math.ceil(r.width) + 20, Math.ceil(r.height) + 20)
})
