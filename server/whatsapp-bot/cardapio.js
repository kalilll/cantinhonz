const fs = require('fs');
const path = require('path');
const { salvarCardapioPng } = require('./gerarCardapio');
const { itensDoSitePara } = require('./cardapioDoSite');
const { DIAS_SEMANA, nomeDiaSemana } = require('../disponibilidadeHoje');

const IMAGES_DIR = path.join(__dirname, 'images');

const LINK_PEDIDO = process.env.PUBLIC_URL || 'https://seu-link-de-pedido.com';

const CARDAPIO_SEMANA = {
  // 0 = domingo (sem cardapio, restaurante fechado), 1 = segunda, ... 6 = sabado
  1: { imagem: path.join(IMAGES_DIR, 'segunda.jpeg'), legenda: 'Cardápio de segunda-feira' },
  2: { imagem: path.join(IMAGES_DIR, 'terca.jpeg'), legenda: 'Cardápio de terça-feira' },
  3: { imagem: path.join(IMAGES_DIR, 'quarta.jpeg'), legenda: 'Cardápio de quarta-feira' },
  4: { imagem: path.join(IMAGES_DIR, 'quinta.jpeg'), legenda: 'Cardápio de quinta-feira' },
  5: { imagem: path.join(IMAGES_DIR, 'sexta.jpeg'), legenda: 'Cardápio de sexta-feira' },
  6: { imagem: path.join(IMAGES_DIR, 'sabado.jpeg'), legenda: 'Cardápio de sábado' },
};

function diaDaSemanaNoFuso(date) {
  return DIAS_SEMANA.indexOf(nomeDiaSemana(date));
}

// Próxima data (a partir de hoje) que cai num certo dia da semana (0 a 6).
function proximaDataComDiaDaSemana(diaSemana) {
  if (!Number.isInteger(diaSemana) || diaSemana < 0 || diaSemana > 6) {
    throw new Error('Dia da semana inválido: informe um inteiro de 0 (domingo) a 6 (sábado).');
  }
  const data = new Date();
  for (let i = 0; i < 7; i += 1) {
    if (diaDaSemanaNoFuso(data) === diaSemana) return data;
    data.setDate(data.getDate() + 1);
  }
  return data;
}

function dadosDoDia(data = new Date()) {
  const dataBase = typeof data === 'number' ? proximaDataComDiaDaSemana(data) : data;
  const diaSemana = diaDaSemanaNoFuso(dataBase);
  const arquivo = path.join(__dirname, 'data', 'cardapio-semanal.json');
  const { padrao = {}, dias = {} } = JSON.parse(fs.readFileSync(arquivo, 'utf-8'));
  const base = { ...padrao, ...(dias[diaSemana] || {}), dia: diaSemana };

  let doSite = {};
  try {
    doSite = itensDoSitePara(dataBase);
  } catch (erro) {
    console.error('[whatsapp-bot] Não consegui ler o cardápio do painel, usando o padrão:', erro.message);
  }
  return { ...base, ...doSite };
}

function legendaCompleta(legendaBase) {
  return `${legendaBase}\n\nPeça já: ${LINK_PEDIDO}`;
}

function getCardapioDoDia(date = new Date()) {
  const diaSemana = diaDaSemanaNoFuso(date);
  const item = CARDAPIO_SEMANA[diaSemana];
  if (!item) return null;

  let imagem = item.imagem;
  try {
    imagem = salvarCardapioPng(dadosDoDia(date));
  } catch (erro) {
    console.error('[whatsapp-bot] Não consegui gerar a imagem do cardápio, usando a imagem fixa:', erro.message);
  }

  return {
    imagem,
    legenda: legendaCompleta(item.legenda),
  };
}

module.exports = { getCardapioDoDia, dadosDoDia, CARDAPIO_SEMANA, LINK_PEDIDO };
