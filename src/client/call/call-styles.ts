import shell from './call-shell.css?raw'
import stage from './call-stage.css?raw'
import captions from './call-captions.css?raw'
import incoming from './call-incoming.css?raw'
import immersive from './call-immersive.css?raw'
import options from './call-options.css?raw'
import dock from './call-dock.css?raw'

// Keep cascade order identical for call windows, incoming calls and the preview.
const callStyles = [shell, stage, captions, incoming, immersive, options, dock].join('\n')
export default callStyles
