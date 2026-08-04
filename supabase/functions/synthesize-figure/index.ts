import { createSpeechHandler } from './handler.ts'
import { createRuntimeDependencies } from './runtime.ts'

Deno.serve(createSpeechHandler(createRuntimeDependencies()))
