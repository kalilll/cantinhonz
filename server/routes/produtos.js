const express = require("express");
const { v4: uuid } = require("uuid");
const db = require("../db");
const { exigirAdmin } = require("../middleware/auth");

const router = express.Router();

function precoValido(valor) {
  if (valor === undefined || valor === null || valor === "") return false;
  const num = Number(valor);
  return Number.isFinite(num) && num >= 0;
}

// Público: lista o cardápio (só itens disponíveis)
router.get("/", (req, res) => {
  const produtos = db.getProdutos().filter((p) => p.disponivel !== false);
  res.json(produtos);
});

// Admin: lista tudo, incluindo itens indisponíveis
router.get("/todos", exigirAdmin, (req, res) => {
  res.json(db.getProdutos());
});

// Admin: cria produto
router.post("/", exigirAdmin, (req, res) => {
  const { nome, descricao, preco, categoria, imagem, disponivel } = req.body || {};

  if (typeof nome !== "string" || !nome.trim() || !precoValido(preco)) {
    return res.status(400).json({ erro: "Nome e preço válido são obrigatórios." });
  }

  const produtos = db.getProdutos();
  const novo = {
    id: uuid(),
    nome: nome.trim(),
    descricao: typeof descricao === "string" ? descricao.trim() : "",
    preco: Number(Number(preco).toFixed(2)),
    categoria: typeof categoria === "string" && categoria.trim() ? categoria.trim() : "Outros",
    imagem: typeof imagem === "string" ? imagem.trim() : "",
    disponivel: disponivel !== false,
  };
  produtos.push(novo);
  db.salvarProdutos(produtos);
  res.status(201).json(novo);
});

// Admin: edita produto
router.put("/:id", exigirAdmin, (req, res) => {
  const produtos = db.getProdutos();
  const idx = produtos.findIndex((p) => p.id === req.params.id);

  if (idx === -1) {
    return res.status(404).json({ erro: "Produto não encontrado." });
  }

  const { nome, descricao, preco, categoria, imagem, disponivel } = req.body || {};
  if (nome !== undefined && (typeof nome !== "string" || !nome.trim())) {
    return res.status(400).json({ erro: "Nome do produto inválido." });
  }
  if (preco !== undefined && !precoValido(preco)) {
    return res.status(400).json({ erro: "Preço inválido (deve ser um número maior ou igual a zero)." });
  }

  produtos[idx] = {
    ...produtos[idx],
    nome: nome !== undefined ? nome.trim() : produtos[idx].nome,
    descricao: descricao !== undefined ? String(descricao).trim() : produtos[idx].descricao,
    preco: preco !== undefined ? Number(Number(preco).toFixed(2)) : produtos[idx].preco,
    categoria: categoria !== undefined && String(categoria).trim() ? String(categoria).trim() : produtos[idx].categoria,
    imagem: imagem !== undefined ? String(imagem).trim() : produtos[idx].imagem,
    disponivel: disponivel !== undefined ? Boolean(disponivel) : produtos[idx].disponivel,
  };

  db.salvarProdutos(produtos);
  res.json(produtos[idx]);
});

// Admin: remove produto
router.delete("/:id", exigirAdmin, (req, res) => {
  const produtos = db.getProdutos();
  const restantes = produtos.filter((p) => p.id !== req.params.id);

  if (restantes.length === produtos.length) {
    return res.status(404).json({ erro: "Produto não encontrado." });
  }

  db.salvarProdutos(restantes);
  res.json({ ok: true });
});

module.exports = router;
