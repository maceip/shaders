import {defineConfig} from 'vite'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

export default defineConfig({
    root: fileURLToPath(new URL('.', import.meta.url)),
    server: {host: '127.0.0.1', port: 5174, strictPort: true, fs: {allow: [fileURLToPath(new URL('../..', import.meta.url))]}},
    plugins: [{name: 'local-reference', configureServer(server) {
        server.middlewares.use('/reference.gif', async (_request, response) => {
            try {
                // Serve the original bytes unchanged, without extracting or
                // processing frames. Only the comparison pane requests this URL.
                const bytes = await readFile('/Users/mac/Desktop/1016.gif')
                response.setHeader('Content-Type', 'image/gif')
                response.setHeader('X-Reference-Available', 'true')
                response.end(bytes)
            } catch {
                response.statusCode = 204
                response.setHeader('X-Reference-Available', 'false')
                response.end()
            }
        })
    }}],
})
