// Gera a imagem do cardápio do dia a partir de um design fixo,
// preenchendo dia da semana, preço e os itens de cada seção.
// Renderiza um SVG em PNG com o resvg.

const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const IMAGES_DIR = path.join(__dirname, 'images');
const FOTOS_DIR = path.join(IMAGES_DIR, 'fotos');
const FONTS_DIR = path.join(__dirname, 'fonts');

const LARGURA = 1414;
const COR_LARANJA = '#FF7A00';
const COR_FAIXA = '#3B3B3B';
const COR_FUNDO_CLARO = '#FFEEE3';
const COR_FUNDO_LISTRA = '#FFE8D8';

const FONT_FILES = [
  path.join(FONTS_DIR, 'Montserrat_500Medium.ttf'),
  path.join(FONTS_DIR, 'Montserrat_600SemiBold.ttf'),
  path.join(FONTS_DIR, 'Montserrat_700Bold.ttf'),
];

let cacheOpcoesFonte = null;
function opcoesFonte() {
  if (cacheOpcoesFonte) return cacheOpcoesFonte;
  const existentes = FONT_FILES.filter((f) => fs.existsSync(f));
  cacheOpcoesFonte = {
    fontFiles: existentes,
    loadSystemFonts: existentes.length === 0,
    defaultFontFamily: 'Montserrat',
  };
  return cacheOpcoesFonte;
}

const SECOES = [
  { chave: 'arroz', titulo: 'ARROZ', rotulo: 'ARROZ', lado: 'esquerda', raio: 146 },
  { chave: 'acompanhamentos', titulo: 'ACOMPANHAMENTOS', rotulo: 'ACOMPANHAMENTOS', lado: 'direita', raio: 150 },
  { chave: 'proteinas', titulo: 'PROTEÍNAS', rotulo: 'PROTEÍNAS', lado: 'esquerda', raio: 172 },
  { chave: 'saladas', titulo: 'SALADAS', rotulo: 'SALADA', lado: 'direita', raio: 145 },
];

const DIAS_NOME = {
  0: 'DOMINGO',
  1: 'SEGUNDA-FEIRA',
  2: 'TERÇA-FEIRA',
  3: 'QUARTA-FEIRA',
  4: 'QUINTA-FEIRA',
  5: 'SEXTA-FEIRA',
  6: 'SÁBADO',
};

const PILL_DIREITA_X = 1137;
const PILL_ESQUERDA_X = 270;
const BORDA_FOTO_ESQUERDA = 244;
const BORDA_FOTO_DIREITA = 1195;
const ESPACO_LINHA = 50.5;
const PRIMEIRA_PILULA_Y = 673;

function esc(texto) {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const cacheLargura = new Map();
const CACHE_LARGURA_MAX = 2000;
function larguraTexto(texto, tamanho, peso) {
  const chave = `${peso}|${tamanho}|${texto}`;
  if (cacheLargura.has(chave)) return cacheLargura.get(chave);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="300">` +
    `<text x="0" y="150" font-family="Montserrat" font-weight="${peso}" font-size="${tamanho}">${esc(texto)}</text></svg>`;
  const bbox = new Resvg(svg, { font: opcoesFonte() }).getBBox();
  const largura = bbox ? bbox.width : texto.length * tamanho * 0.6;
  if (cacheLargura.size >= CACHE_LARGURA_MAX) {
    cacheLargura.clear();
  }
  cacheLargura.set(chave, largura);
  return largura;
}

function ajustarTamanho(texto, tamanhoMax, tamanhoMin, larguraMax, peso) {
  let tamanho = tamanhoMax;
  while (tamanho > tamanhoMin && larguraTexto(texto, tamanho, peso) > larguraMax) tamanho -= 1;
  return tamanho;
}

function imagemBase64(arquivo) {
  try {
    return `data:image/png;base64,${fs.readFileSync(arquivo).toString('base64')}`;
  } catch {
    return null;
  }
}

function fundoListrado(altura) {
  let listras = '';
  for (let x = 37; x < LARGURA; x += 141) {
    listras += `<rect x="${x}" y="0" width="70" height="${altura}" fill="${COR_FUNDO_LISTRA}"/>`;
  }
  return `<rect width="${LARGURA}" height="${altura}" fill="${COR_FUNDO_CLARO}"/>${listras}`;
}

function rotuloCurvo(id, texto, cx, cy, raio, lado) {
  const R = raio + 12;
  const anguloCentro = lado === 'esquerda' ? 270 : 90;
  const metade = 100;
  const ponto = (graus) => {
    const rad = (graus * Math.PI) / 180;
    return [cx + R * Math.sin(rad), cy - R * Math.cos(rad)];
  };
  const [x1, y1] = ponto(anguloCentro - metade);
  const [x2, y2] = ponto(anguloCentro + metade);
  return (
    `<path id="${id}" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${R} ${R} 0 1 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none"/>` +
    `<text font-family="Montserrat" font-weight="500" font-size="30" letter-spacing="8" fill="${COR_LARANJA}" text-anchor="middle">` +
    `<textPath href="#${id}" startOffset="50%">${esc(texto)}</textPath></text>`
  );
}

function geometria(secao) {
  const esquerda = secao.lado === 'esquerda';
  const cx = esquerda ? BORDA_FOTO_ESQUERDA + secao.raio : BORDA_FOTO_DIREITA - secao.raio;
  const bordaFoto = esquerda ? cx + secao.raio : cx - secao.raio;
  const bulletX = esquerda ? bordaFoto + 57 : PILL_ESQUERDA_X + 100;
  const tituloX = esquerda ? bordaFoto + 0.38 * (PILL_DIREITA_X - bordaFoto) : bulletX - 34;
  const textoX = bulletX + 37;
  return {
    esquerda,
    cx,
    bulletX,
    tituloX,
    textoX,
    larguraMaxItem: (esquerda ? PILL_DIREITA_X : bordaFoto) - 40 - textoX,
    larguraMaxTitulo: esquerda
      ? 2 * Math.min(tituloX - bordaFoto - 20, PILL_DIREITA_X - 40 - tituloX)
      : bordaFoto - 30 - tituloX,
  };
}

function linhasDoItem(item, larguraMax) {
  if (larguraTexto(item, 30, 500) <= larguraMax) {
    return [{ texto: item, bullet: true, tamanho: ajustarTamanho(item, 38, 30, larguraMax, 500) }];
  }
  const palavras = item.split(/\s+/);
  let melhor = null;
  for (let i = 1; i < palavras.length; i += 1) {
    const l1 = palavras.slice(0, i).join(' ');
    const l2 = palavras.slice(i).join(' ');
    const pior = Math.max(larguraTexto(l1, 32, 500), larguraTexto(l2, 32, 500));
    if (!melhor || pior < melhor.pior) melhor = { l1, l2, pior };
  }
  if (!melhor) return [{ texto: item, bullet: true, tamanho: 26 }];
  return [
    { texto: melhor.l1, bullet: true, tamanho: ajustarTamanho(melhor.l1, 34, 24, larguraMax, 500) },
    { texto: melhor.l2, bullet: false, tamanho: ajustarTamanho(melhor.l2, 34, 24, larguraMax, 500) },
  ];
}

function alturaDaSecao(qtdLinhas) {
  return Math.max(210, 140 + (qtdLinhas - 1) * ESPACO_LINHA + 52);
}

function montarSecao(secao, linhas, topo, id) {
  const g = geometria(secao);
  const altura = alturaDaSecao(linhas.length);
  const centroY = topo + altura / 2;
  const pilulaX = g.esquerda ? g.cx : PILL_ESQUERDA_X;
  const pilulaLargura = g.esquerda ? PILL_DIREITA_X - g.cx : PILL_DIREITA_X - PILL_ESQUERDA_X;

  let svg = `<rect x="${pilulaX}" y="${topo}" width="${pilulaLargura}" height="${altura}" rx="${altura / 2}" fill="${COR_LARANJA}"/>`;

  const foto = imagemBase64(path.join(FOTOS_DIR, `${secao.chave}.png`));
  if (foto) {
    svg += `<image href="${foto}" x="${g.cx - secao.raio}" y="${centroY - secao.raio}" width="${secao.raio * 2}" height="${secao.raio * 2}"/>`;
    svg += rotuloCurvo(`arco-${id}`, secao.rotulo, g.cx, centroY, secao.raio, secao.lado);
  }

  const tituloTamanho = ajustarTamanho(secao.titulo, 45, 32, g.larguraMaxTitulo, 700);
  svg += `<text x="${g.tituloX}" y="${topo + 80}" text-anchor="${g.esquerda ? 'middle' : 'start'}" font-family="Montserrat" font-weight="700" font-size="${tituloTamanho}" fill="#FFFFFF">${esc(secao.titulo)}</text>`;

  linhas.forEach((linha, i) => {
    const baseline = topo + 140 + i * ESPACO_LINHA;
    if (linha.bullet) svg += `<circle cx="${g.bulletX}" cy="${baseline - 13}" r="6.5" fill="#FFFFFF"/>`;
    svg += `<text x="${g.textoX}" y="${baseline}" font-family="Montserrat" font-weight="500" font-size="${linha.tamanho}" fill="#FFFFFF">${esc(linha.texto)}</text>`;
  });

  return { svg, altura, centroY, raio: secao.raio };
}

function montarSvg(dados) {
  const secoesAtivas = SECOES.filter((s) => Array.isArray(dados[s.chave]) && dados[s.chave].length > 0).map(
    (s) => ({
      secao: s,
      linhas: dados[s.chave].flatMap((item) => linhasDoItem(String(item), geometria(s).larguraMaxItem)),
    })
  );

  const excessos = secoesAtivas.map(({ secao, linhas }) =>
    Math.max(0, secao.raio - alturaDaSecao(linhas.length) / 2)
  );

  let y = PRIMEIRA_PILULA_Y;
  let corpo = '';
  let fundoFinal = y;
  secoesAtivas.forEach(({ secao, linhas }, i) => {
    const r = montarSecao(secao, linhas, y, secao.chave);
    corpo += r.svg;
    const espaco = Math.max(52, excessos[i] + 22, i + 1 < excessos.length ? excessos[i + 1] + 22 : 0);
    fundoFinal = Math.max(y + r.altura, r.centroY + r.raio);
    y += r.altura + espaco;
  });

  let altura = Math.max(1500, Math.round(fundoFinal + 67));

  let rodape = '';
  if (Array.isArray(dados.rodape) && dados.rodape.length > 0) {
    dados.rodape.forEach((linha, i) => {
      rodape += `<text x="${LARGURA / 2}" y="${altura + 50 + i * 46}" text-anchor="middle" font-family="Montserrat" font-weight="600" font-size="34" fill="${COR_FAIXA}">${esc(linha)}</text>`;
    });
    altura += 40 + dados.rodape.length * 46;
  }

  const logo = imagemBase64(path.join(IMAGES_DIR, 'logo.png'));
  const nomeDia = DIAS_NOME[dados.dia] || '';
  const preco = dados.preco || '';
  const subtitulo = dados.subtitulo || '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${LARGURA}" height="${altura}" viewBox="0 0 ${LARGURA} ${altura}">` +
    fundoListrado(altura) +
    (logo ? `<image href="${logo}" x="560" y="0" width="270" height="200"/>` : '') +
    `<text x="${LARGURA / 2}" y="266" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="44" fill="${COR_LARANJA}">CARDÁPIO DO DIA</text>` +
    `<rect x="0" y="280" width="${LARGURA}" height="71" fill="${COR_FAIXA}"/>` +
    `<text x="${LARGURA / 2 + 15}" y="333" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="50" letter-spacing="30" fill="#FFFFFF">${esc(nomeDia)}</text>` +
    `<rect x="327" y="391" width="760" height="166" rx="83" fill="${COR_LARANJA}"/>` +
    `<text x="${LARGURA / 2}" y="470" text-anchor="middle" font-family="Montserrat" font-weight="700" font-size="72" fill="#FFFFFF">${esc(preco)}</text>` +
    `<text x="${LARGURA / 2}" y="528" text-anchor="middle" font-family="Montserrat" font-weight="600" font-size="38" fill="#FFFFFF">${esc(subtitulo)}</text>` +
    corpo +
    rodape +
    `</svg>`
  );
}

function gerarCardapioPng(dados) {
  const svg = montarSvg(dados);
  return new Resvg(svg, { font: opcoesFonte(), fitTo: { mode: 'original' } }).render().asPng();
}

function salvarCardapioPng(dados, destino = path.join(IMAGES_DIR, 'gerado-hoje.png')) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, gerarCardapioPng(dados));
  return destino;
}

module.exports = { gerarCardapioPng, salvarCardapioPng, montarSvg };
