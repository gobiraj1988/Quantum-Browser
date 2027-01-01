'use strict'
const q = window.quantum
fill($('#no'), icon('close', 14))
$('#no').onclick = () => q.call('pill', 'close')
$('#get').onclick = () => q.call('pill', 'get')
q.on('pill', (d) => {
  fill($('#get'), icon('download', 17), d.count > 1 ? `Download (${d.count})` : `Download ${d.kind}`)
  const r = $('#pill').getBoundingClientRect()
  q.call('pill-size', Math.ceil(r.width) + 16, Math.ceil(r.height) + 16)
})
