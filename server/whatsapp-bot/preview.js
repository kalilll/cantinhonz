// Gera uma prévia do cardápio sem precisar subir o bot:
//   npm run cardapio:preview          -> cardápio de hoje
//   npm run cardapio:preview -- 4     -> quinta-feira (0=dom ... 6=sáb)
// O arquivo sai em server/whatsapp-bot/images/preview.png
const path = require('path');
const { dadosDoDia } = require('./cardapio');
const { salvarCardapioPng } = require('./gerarCardapio');

const dia = process.argv[2] !== undefined ? Number(process.argv[2]) : new Date().getDay();
const destino = salvarCardapioPng(dadosDoDia(dia), path.join(__dirname, 'images', 'preview.png'));
console.log(`Prévia do dia ${dia} gerada em: ${destino}`);
