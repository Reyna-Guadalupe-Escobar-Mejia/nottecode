import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ command, mode }) => ({
  // Rutas relativas: funciona en GitHub Pages sin importar el nombre del repositorio.
  base: './',
  // HTTPS solo con `npm run dev:ipad`, para que Safari en el iPad permita el micrófono.
  // En la PC (`npm run dev`) se usa http://localhost, que el navegador ya considera seguro.
  plugins: command === 'serve' && mode === 'ipad' ? [basicSsl()] : [],
}));
