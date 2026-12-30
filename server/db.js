// Camada simples de persistência usando arquivos JSON com escrita atômica.
// Para um volume maior de pedidos, troque isto por um banco de verdade
// (Postgres, MySQL, SQLite etc.) mantendo a mesma interface.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// Pasta dos dados. Em produção (Render), DATA_DIR aponta pro disco persistente
// — sem isso, pedidos e cardápios gravados em arquivo seriam apagados a cada
// deploy. Sem DATA_DIR, usa server/data como sempre.
const DATA_DIR_PADRAO = path.join(__dirname, "data");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : DATA_DIR_PADRAO;

// Na primeira execução com um disco novo, copia os arquivos que vêm no projeto
// (cardápio, config...) sem sobrescrever nada que já exista.
if (DATA_DIR !== DATA_DIR_PADRAO) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const arquivo of fs.readdirSync(DATA_DIR_PADRAO)) {
    const destino = path.join(DATA_DIR, arquivo);
    if (!fs.existsSync(destino)) fs.copyFileSync(path.join(DATA_DIR_PADRAO, arquivo), destino);
  }
}

const PRODUTOS_PATH = path.join(DATA_DIR, "produtos.json");
const PEDIDOS_PATH = path.join(DATA_DIR, "pedidos.json");
const OPCOES_QUENTINHA_PATH = path.join(DATA_DIR, "opcoes-quentinha.json");
const DISPONIBILIDADE_SEMANAL_PATH = path.join(DATA_DIR, "disponibilidade-semanal.json");
const SUBSTITUICOES_PATH = path.join(DATA_DIR, "substituicoes-data.json");
const CONFIG_ENTREGA_PATH = path.join(DATA_DIR, "config-entrega.json");

function lerJSON(caminho, padrao = []) {
  try {
    const conteudo = fs.readFileSync(caminho, "utf-8").trim();
    if (!conteudo) return padrao;
    return JSON.parse(conteudo);
  } catch (erro) {
    if (erro.code === "ENOENT") return padrao;
    console.error(`[db] Erro ao ler ${path.basename(caminho)}:`, erro.message);
    throw erro;
  }
}

// Escrita atômica: grava em arquivo temporário na mesma pasta e renomeia,
// evitando corrupção do JSON caso o processo seja interrompido no meio da gravação.
function escreverJSON(caminho, dados) {
  const dir = path.dirname(caminho);
  fs.mkdirSync(dir, { recursive: true });
  const temp = `${caminho}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(dados, null, 2), "utf-8");
    fs.renameSync(temp, caminho);
  } catch (erro) {
    try {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    } catch {
      // ignora erro ao limpar temporário
    }
    throw erro;
  }
}

// ---- Produtos ----
function getProdutos() {
  return lerJSON(PRODUTOS_PATH, []);
}

function salvarProdutos(produtos) {
  escreverJSON(PRODUTOS_PATH, produtos);
}

// ---- Pedidos ----
function getPedidos() {
  return lerJSON(PEDIDOS_PATH, []);
}

function salvarPedidos(pedidos) {
  escreverJSON(PEDIDOS_PATH, pedidos);
}

// Operações síncronas de leitura-modificação-escrita sobre pedidos.json.
// Evitam que chamadas assíncronas (Mercado Pago / Telegram) sobrescrevam
// pedidos criados ou atualizados concorrentemente enquanto aguardavam rede.
function adicionarPedido(pedido) {
  const pedidos = getPedidos();
  pedidos.push(pedido);
  salvarPedidos(pedidos);
  return pedido;
}

function atualizarPedido(pedidoId, mutador) {
  const pedidos = getPedidos();
  const idx = pedidos.findIndex((p) => p.id === pedidoId);
  if (idx === -1) return null;
  const resultado = mutador(pedidos[idx]);
  if (resultado === false) return pedidos[idx];
  salvarPedidos(pedidos);
  return pedidos[idx];
}

function removerPedido(pedidoId) {
  const pedidos = getPedidos();
  const restantes = pedidos.filter((p) => p.id !== pedidoId);
  if (restantes.length === pedidos.length) return false;
  salvarPedidos(restantes);
  return true;
}

// ---- Opções do "monte sua quentinha" ----
function getOpcoesQuentinha() {
  return lerJSON(OPCOES_QUENTINHA_PATH, { tamanhos: [], grupos: [] });
}

function salvarOpcoesQuentinha(opcoes) {
  escreverJSON(OPCOES_QUENTINHA_PATH, opcoes);
}

// ---- Disponibilidade por dia da semana ----
// Formato: { "segunda": { "proteinas": ["id1","id2"], "acompanhamentos": [...] }, ... }
function getDisponibilidadeSemanal() {
  try {
    return lerJSON(DISPONIBILIDADE_SEMANAL_PATH, {});
  } catch {
    return {};
  }
}

function salvarDisponibilidadeSemanal(dados) {
  escreverJSON(DISPONIBILIDADE_SEMANAL_PATH, dados);
}

// ---- Substituições pontuais para uma data específica (YYYY-MM-DD) ----
// Formato: { "2026-07-22": { "proteinas": ["id1"], "acompanhamentos": [...] } }
function getSubstituicoes() {
  try {
    return lerJSON(SUBSTITUICOES_PATH, {});
  } catch {
    return {};
  }
}

function salvarSubstituicoes(dados) {
  escreverJSON(SUBSTITUICOES_PATH, dados);
}

// ---- Configuração de entrega (por distância em km) ----
function getConfigEntrega() {
  return lerJSON(CONFIG_ENTREGA_PATH, {
    modo: "distancia",
    distancia: {
      coordenadasRestaurante: { lat: 0, lng: 0 },
      cidadeReferencia: "",
      taxaBase: 0,
      precoPorKm: 0,
      fatorRota: 1.3,
      raioMaximoKm: 10,
    },
  });
}

function salvarConfigEntrega(config) {
  escreverJSON(CONFIG_ENTREGA_PATH, config);
}

module.exports = {
  getProdutos,
  salvarProdutos,
  getPedidos,
  salvarPedidos,
  adicionarPedido,
  atualizarPedido,
  removerPedido,
  getOpcoesQuentinha,
  salvarOpcoesQuentinha,
  getDisponibilidadeSemanal,
  salvarDisponibilidadeSemanal,
  getSubstituicoes,
  salvarSubstituicoes,
  getConfigEntrega,
  salvarConfigEntrega,
};
