// Entry point for the portable practice preview. No backend or session access.
import {createPractice} from './practice.js'
import {icon} from './icons.js'
import createModule from './vendor/verovio-module.mjs'
import {VerovioToolkit} from './vendor/verovio.mjs'

let modulePromise
async function createToolkit(){
  modulePromise??=createModule()
  return new VerovioToolkit(await modulePromise)
}
createPractice(document.getElementById('practice'),{createToolkit,icon}).enter(null)
document.getElementById('jumpTune').onclick=()=>document.getElementById('vn').scrollIntoView({block:'start'})
