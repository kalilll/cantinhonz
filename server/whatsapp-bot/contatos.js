const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { CONTATOS_PATH, prepararPastas } = require('./caminhos');

prepararPastas();

function carregarContatos() {
  try {
    const raw = fs.readFileSync(CONTATOS_PATH, 'utf-8').trim();
    return raw ? JSON.parse(raw) : [];
  } catch (erro) {
    if (erro.code === 'ENOENT') return [];
    throw erro;
  }
}

function salvarContatos(contatos) {
  const temp = `${CONTATOS_PATH}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(contatos, null, 2), 'utf-8');
    fs.renameSync(temp, CONTATOS_PATH);
  } catch (erro) {
    try {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    } catch {
      // ignora erro ao remover arquivo temporário
    }
    throw erro;
  }
}

// Deixa o número só com dígitos e garante o código do país (55) para números BR.
// Rejeita entradas curtas/longas demais para evitar sujeira na lista de contatos.
function normalizarNumeroWhatsapp(numero) {
  const digitos = String(numero || '').replace(/\D/g, '');
  if (!digitos) return '';
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  if (digitos.length >= 12 && digitos.length <= 15) return digitos;
  return '';
}

// No Brasil, o mesmo celular pode estar salvo com ou sem o 9º dígito
// (55 + DDD + 9XXXXXXXX vs 55 + DDD + XXXXXXXX). Gera ambas as formas para
// evitar duplicados e falsos negativos na verificação do checkout.
function variacoesNumeroBR(numeroLimpo) {
  const variacoes = new Set([numeroLimpo]);
  if (numeroLimpo.startsWith('55') && numeroLimpo.length === 13 && numeroLimpo[4] === '9') {
    variacoes.add(`55${numeroLimpo.slice(2, 4)}${numeroLimpo.slice(5)}`);
  } else if (numeroLimpo.startsWith('55') && numeroLimpo.length === 12) {
    variacoes.add(`55${numeroLimpo.slice(2, 4)}9${numeroLimpo.slice(4)}`);
  }
  return variacoes;
}

function jaEstaNaLista(numero) {
  const numeroLimpo = normalizarNumeroWhatsapp(numero);
  if (!numeroLimpo) return false;
  const variacoes = variacoesNumeroBR(numeroLimpo);
  const contatos = carregarContatos();
  return contatos.some((c) => variacoes.has(c.numero));
}

function adicionarContato(numero, nome) {
  const contatos = carregarContatos();
  const numeroLimpo = normalizarNumeroWhatsapp(numero);
  if (!numeroLimpo) {
    return { ok: false, motivo: 'Número inválido. Informe DDD + número (ex: 5586999998888).' };
  }
  const variacoes = variacoesNumeroBR(numeroLimpo);
  if (contatos.some((c) => variacoes.has(c.numero))) {
    return { ok: false, motivo: 'Esse número já está na lista.' };
  }
  contatos.push({ numero: numeroLimpo, nome: String(nome || '').trim() || numeroLimpo });
  salvarContatos(contatos);
  return { ok: true, contatos };
}

function removerContato(numero) {
  const contatos = carregarContatos();
  const numeroLimpo = normalizarNumeroWhatsapp(numero);
  if (!numeroLimpo) {
    return { ok: false, motivo: 'Número inválido.' };
  }
  const variacoes = variacoesNumeroBR(numeroLimpo);
  const novaLista = contatos.filter((c) => !variacoes.has(c.numero));
  if (novaLista.length === contatos.length) {
    return { ok: false, motivo: 'Não encontrei esse número na lista.' };
  }
  salvarContatos(novaLista);
  return { ok: true, contatos: novaLista };
}

function listarContatosTexto() {
  const contatos = carregarContatos();
  if (contatos.length === 0) return 'A lista de contatos está vazia.';
  return contatos
    .map((c, i) => `${i + 1}. ${c.nome} - ${c.numero}`)
    .join('\n');
}

module.exports = {
  carregarContatos,
  salvarContatos,
  normalizarNumeroWhatsapp,
  variacoesNumeroBR,
  jaEstaNaLista,
  adicionarContato,
  removerContato,
  listarContatosTexto,
};
