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

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
  },
  // Lokalnie strona działa na porcie Vite, a logowanie i dane daje serwer z `npm run server`.
  server: {
    proxy: { '/api': 'http://localhost:3000', '/rest': 'http://localhost:3000' },
  },
  plugins: [
    react(),
    tailwindcss(),
    versionManifest(buildId),
  ],
})
