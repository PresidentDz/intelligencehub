import { register } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

register(pathToFileURL(fileURLToPath(new URL('./ts-resolve.mjs', import.meta.url))).href)
