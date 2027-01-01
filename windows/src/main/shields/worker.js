'use strict'
// Builds the filter engine off the main thread, because parsing the full lists takes a few seconds.
const { parentPort, workerData } = require('worker_threads')
const fs = require('fs')
const { FiltersEngine } = require('@ghostery/adblocker')
const { normalise } = require('./normalise')

const text = workerData.files.map((f) => { try { return normalise(fs.readFileSync(f, 'utf8')) } catch { return '' } }).join('\n')
const engine = FiltersEngine.parse(text, { enableCompression: true })
const { networkFilters, cosmeticFilters } = engine.getFilters()
parentPort.postMessage({ data: engine.serialize(), rules: networkFilters.length + cosmeticFilters.length })
