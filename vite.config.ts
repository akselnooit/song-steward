import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Unikalny identyfikator builda. Wstrzykiwany do bundla jako __BUILD_ID__ ORAZ
// zapisywany do dist/version.json. Klient porównuje jedno z drugim, by wykryć,
// że na serwerze leży nowszy build (patrz useVersionCheck).
const buildId = String(Date.now())

// Emituje dist/version.json z tym samym buildId co wkompilowany __BUILD_ID__.
// Plik ląduje w korzeniu dist i jest serwowany pod /version.json.
function versionManifest(id: string): Plugin {
  return {
    name: 'ss-version-manifest',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ buildId: id }) })
    },
  }
}

// Składa `src/sw.js` w dist/sw.js z listą plików tej wersji (kod, style, czcionki, obrazki).
function offlineFiles(id: string): Plugin {
  return {
    name: 'ss-offline-files',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter(f => f.startsWith('assets/')).map(f => `/${f}`)
      const entry = Object.values(bundle).find(f => f.type === 'chunk' && f.isEntry)?.fileName
      if (!entry) throw new Error('Brak głównego pliku aplikacji')
      const source = readFileSync('src/sw.js', 'utf8')
        .replace("'__FILES__'", [...files, '/favicon.svg', '/apple-touch-icon.png', '/manifest.json'].map(f => JSON.stringify(f)).join(', '))
        .replace('__ENTRY__', entry)
        .replace('__BUILD_ID__', id)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
  },
  // Lokalnie strona działa na porcie Vite, a logowanie i dane daje serwer z `npm run server`.
  server: {
    proxy: Object.fromEntries(['/api', '/rest', '/oauth', '/mcp', '/.well-known'].map(path => [path, 'http://localhost:3000'])),
  },
  plugins: [
    react(),
    tailwindcss(),
    versionManifest(buildId),
    offlineFiles(buildId),
  ],
})
