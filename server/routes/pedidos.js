const express = require("express");
const crypto = require("crypto");
const { v4: uuid } = require("uuid");
const { MercadoPagoConfig, Preference, Payment } = require("mercadopago");
const db = require("../db");
const { exigirAdmin } = require("../middleware/auth");
const { criarRateLimit, compararSeguro } = require("../middleware/seguranca");
const { validarECalcularMonte, ErroValidacaoMonte } = require("../monteQuentinha");
const { calcularDisponibilidadeEm, formatarDataLocal } = require("../disponibilidadeHoje");
const { notificarCozinha } = require("../notificacoes");
const {
  calcularFretePorEndereco,
  montarQueryEndereco,
  gerarLinkGoogleMaps,
  ErroGeocodificacao,
} = require("../distancia");
const { atualizarStatusPedido, ErroStatusPedido } = require("../pedidosService");
const { adicionarContato } = require("../whatsapp-bot/contatos");

const router = express.Router();

const mpClient = new MercadoPagoConfig({
  accessToken: process.env.MP_ACCESS_TOKEN,
});

const limitarCriacaoPedido = criarRateLimit({
  janelaMs: 10 * 60 * 1000,
  maximo: 25,
  mensagem: "Muitos pedidos enviados em pouco tempo. Aguarde alguns minutos e tente novamente.",
});

const limitarWebhookMp = criarRateLimit({
  janelaMs: 60 * 1000,
  maximo: 60,
  mensagem: "Limite de notificações excedido.",
});

const MAX_ITENS_CARRINHO = 30;
const MAX_QUANTIDADE_ITEM = 50;

function textoLimpo(valor, maxLen) {
  if (valor === undefined || valor === null) return "";
  return String(valor).trim().slice(0, maxLen);
}

function mascararTelefone(telefone) {
  const digitos = String(telefone || "").replace(/\D/g, "");
  if (digitos.length < 4) return "****";
  return `***-${digitos.slice(-4)}`;
}

// Resumo seguro para a tela pública de acompanhamento (evita expor dados
// internos de Telegram/MP, coordenadas GPS e telefone completo).
function pedidoParaPublico(pedido) {
  return {
    id: pedido.id,
    status: pedido.status,
    formaPagamento: pedido.formaPagamento,
    pagamentoDinheiro: pedido.pagamentoDinheiro || null,
    total: pedido.total,
    frete: pedido.frete || null,
    itens: (pedido.itens || []).map((i) => ({
      nome: i.nome,
      quantidade: i.quantidade,
      preco: i.preco,
    })),
    cliente: {
      endereco: pedido.cliente?.endereco || "",
      telefone: mascararTelefone(pedido.cliente?.telefone),
    },
    criadoEm: pedido.criadoEm,
  };
}

// Valida assinatura HMAC do webhook do Mercado Pago quando MP_WEBHOOK_SECRET está configurado.
function validarAssinaturaMercadoPago(req, paymentId) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return true;

  const xSignature = req.headers["x-signature"];
  const xRequestId = req.headers["x-request-id"] || "";
  if (typeof xSignature !== "string") return false;

  let ts = null;
  let v1 = null;
  for (const parte of xSignature.split(",")) {
    const [chave, valor] = parte.split("=", 2).map((s) => s.trim());
    if (chave === "ts") ts = valor;
    if (chave === "v1") v1 = valor;
  }
  if (!ts || !v1) return false;

  const manifesto = `id:${String(paymentId).toLowerCase()};request-id:${xRequestId};ts:${ts};`;
  const calculado = crypto.createHmac("sha256", secret).update(manifesto).digest("hex");
  return compararSeguro(v1.toLowerCase(), calculado.toLowerCase());
}

// Cliente monta o pedido no carrinho e chama esta rota.
// O servidor recalcula todos os preços e a taxa de entrega por distância.
router.post("/", limitarCriacaoPedido, async (req, res) => {
  try {
    const { itens, cliente } = req.body || {};

    if (!Array.isArray(itens) || itens.length === 0) {
      return res.status(400).json({ erro: "O carrinho está vazio." });
    }
    if (itens.length > MAX_ITENS_CARRINHO) {
      return res.status(400).json({ erro: `Máximo de ${MAX_ITENS_CARRINHO} itens por pedido.` });
    }
    if (!cliente || typeof cliente !== "object") {
      return res.status(400).json({ erro: "Dados do cliente inválidos." });
    }

    const nome = textoLimpo(cliente.nome, 120);
    const telefone = textoLimpo(cliente.telefone, 30);
    const cep = textoLimpo(cliente.cep, 15);
    const rua = textoLimpo(cliente.rua, 160);
    const numero = textoLimpo(cliente.numero, 30);
    const complemento = textoLimpo(cliente.complemento, 120);
    const bairroTexto = textoLimpo(cliente.bairroTexto, 100);
    const cidade = textoLimpo(cliente.cidade, 80);
    const uf = textoLimpo(cliente.uf, 10);
    const referencia = textoLimpo(cliente.referencia, 160);
    const observacoes = textoLimpo(cliente.observacoes, 500);

    if (!nome || !telefone || !rua || !numero) {
      return res.status(400).json({ erro: "Nome, telefone, rua e número são obrigatórios." });
    }
    if (telefone.replace(/\D/g, "").length < 8) {
      return res.status(400).json({ erro: "Informe um telefone válido com DDD." });
    }

    const formaPagamento = cliente.formaPagamento === "dinheiro" ? "dinheiro" : "online";

    const endereco =
      `${rua}, ${numero}` +
      (complemento ? ` (${complemento})` : "") +
      (bairroTexto ? ` - ${bairroTexto}` : "") +
      (referencia ? ` — ${referencia}` : "");

    const produtos = db.getProdutos();
    const opcoesQuentinha = db.getOpcoesQuentinha();
    const disponibilidadeHoje = calcularDisponibilidadeEm(
      new Date(),
      db.getDisponibilidadeSemanal(),
      db.getSubstituicoes()
    );

    // Valida todos os itens do carrinho ANTES de consultar a Geocoding API paga do Google.
    const itensPedido = [];
    let total = 0;

    for (const item of itens) {
      if (!item || typeof item !== "object") {
        return res.status(400).json({ erro: "Item inválido no carrinho." });
      }
      const qtdBruta = item.quantidade === undefined ? 1 : Number(item.quantidade);
      if (!Number.isInteger(qtdBruta) || qtdBruta < 1 || qtdBruta > MAX_QUANTIDADE_ITEM) {
        return res.status(400).json({
          erro: `Quantidade inválida (use números inteiros entre 1 e ${MAX_QUANTIDADE_ITEM}).`,
        });
      }
      const quantidade = qtdBruta;

      if (item.tipo === "monte") {
        let resultado;
        try {
          resultado = validarECalcularMonte(item, opcoesQuentinha, disponibilidadeHoje);
        } catch (e) {
          if (e instanceof ErroValidacaoMonte) {
            return res.status(400).json({ erro: e.message });
          }
          throw e;
        }
        total += resultado.preco * quantidade;
        itensPedido.push({
          nome: resultado.nome,
          nomeBase: resultado.nomeBase,
          preco: resultado.preco,
          quantidade,
          ingredientes: resultado.ingredientes,
        });
      } else {
        const produto = produtos.find((p) => p.id === item.id);
        if (!produto) {
          return res.status(400).json({ erro: "Um dos itens do seu carrinho não está mais disponível no cardápio." });
        }
        if (produto.disponivel === false) {
          return res.status(400).json({ erro: `Item indisponível no momento: ${produto.nome}` });
        }
        const precoProduto = Math.max(0, Number(produto.preco) || 0);
        total += precoProduto * quantidade;
        itensPedido.push({
          id: produto.id,
          nome: produto.nome,
          preco: precoProduto,
          quantidade,
        });
      }
    }

    // Taxa de entrega calculada exclusivamente por distância (km) no servidor.
    const configEntrega = db.getConfigEntrega();
    const configDistancia = configEntrega.distancia || {};
    let frete = null;
    let localizacao = null;

    const enderecoTexto = montarQueryEndereco({
      rua,
      numero,
      bairro: bairroTexto,
      cidade,
      uf,
      cidadeReferencia: configDistancia.cidadeReferencia,
    });

    try {
      const resultado = await calcularFretePorEndereco(enderecoTexto, configDistancia);
      if (!resultado.dentroDoRaio) {
        return res.status(400).json({
          erro: `Esse endereço está fora da nossa área de entrega (raio de até ${configDistancia.raioMaximoKm} km).`,
        });
      }
      frete = {
        tipo: "distancia",
        distanciaKm: resultado.distanciaKm,
        taxa: resultado.taxa,
      };
      localizacao = {
        lat: resultado.lat,
        lng: resultado.lng,
        enderecoEncontrado: resultado.enderecoEncontrado,
      };
    } catch (e) {
      if (e instanceof ErroGeocodificacao) {
        return res.status(400).json({ erro: e.message });
      }
      throw e;
    }

    if (frete && frete.taxa > 0) {
      total += frete.taxa;
    }
    total = Number(total.toFixed(2));

    let pagamentoDinheiro = null;
    if (formaPagamento === "dinheiro") {
      if (cliente.trocoPara !== undefined && cliente.trocoPara !== null && cliente.trocoPara !== "") {
        const trocoPara = Number(cliente.trocoPara);
        if (!Number.isFinite(trocoPara) || trocoPara < total || trocoPara > 10000) {
          return res.status(400).json({
            erro: "Informe um valor válido para troco (maior ou igual ao total do pedido).",
          });
        }
        pagamentoDinheiro = { trocoPara: Number(trocoPara.toFixed(2)), troco: Number((trocoPara - total).toFixed(2)) };
      } else {
        pagamentoDinheiro = { trocoPara: null, troco: 0 };
      }
    }

    const pedidoId = uuid();
    const pedido = {
      id: pedidoId,
      itens: itensPedido,
      frete,
      total,
      localizacao,
      linkMapa: localizacao ? gerarLinkGoogleMaps(localizacao.lat, localizacao.lng) : null,
      cliente: {
        nome,
        telefone,
        cep,
        rua,
        numero,
        complemento,
        bairroTexto,
        cidade,
        uf,
        referencia,
        endereco,
        observacoes,
      },
      formaPagamento,
      pagamentoDinheiro,
      status: formaPagamento === "dinheiro" ? "pago" : "aguardando_pagamento",
      criadoEm: new Date().toISOString(),
    };

    // Grava de forma atômica sem manter array em memória através de chamadas async.
    db.adicionarPedido(pedido);

    if (cliente.receberCardapioWhatsapp) {
      try {
        adicionarContato(telefone, nome);
      } catch (erro) {
        console.error("[whatsapp-bot] Falha ao inscrever cliente na lista do cardápio:", erro.message);
      }
    }

    if (formaPagamento === "dinheiro") {
      const referenciaMsg = await notificarCozinha(pedido);
      if (referenciaMsg) {
        db.atualizarPedido(pedidoId, (p) => {
          p.telegram = { ...(p.telegram || {}), cozinha: referenciaMsg };
        });
      }
      return res.status(201).json({ pedidoId, linkPagamento: null });
    }

    const itensParaPagamento = itensPedido
      .filter((i) => i.preco > 0)
      .map((i) => ({
        title: i.nome.slice(0, 250),
        quantity: i.quantidade,
        unit_price: i.preco,
        currency_id: "BRL",
      }));

    if (frete && frete.taxa > 0) {
      itensParaPagamento.push({
        title: `Taxa de entrega — ${frete.distanciaKm} km`,
        quantity: 1,
        unit_price: frete.taxa,
        currency_id: "BRL",
      });
    }

    if (itensParaPagamento.length === 0 || total <= 0) {
      return res.status(400).json({ erro: "O valor total do pedido precisa ser maior que zero para pagamento online." });
    }

    const baseUrl = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
    const preference = new Preference(mpClient);
    let resultado;
    try {
      resultado = await preference.create({
        body: {
          items: itensParaPagamento,
          external_reference: pedidoId,
          back_urls: {
            success: `${baseUrl}/pedido-confirmado.html?id=${pedidoId}`,
            pending: `${baseUrl}/pedido-confirmado.html?id=${pedidoId}`,
            failure: `${baseUrl}/checkout.html?erro=pagamento`,
          },
          auto_return: "approved",
          notification_url: `${baseUrl}/api/pedidos/webhook`,
          payment_methods: {
            excluded_payment_types: [{ id: "ticket" }],
            installments: 1,
          },
        },
      });
    } catch (erroMp) {
      // Remove o pedido órfão para não poluir o painel se o Mercado Pago falhar.
      db.removerPedido(pedidoId);
      throw erroMp;
    }

    db.atualizarPedido(pedidoId, (p) => {
      p.mpPreferenceId = resultado.id;
    });

    res.status(201).json({
      pedidoId,
      linkPagamento: resultado.init_point,
    });
  } catch (erro) {
    console.error("Erro ao criar pedido:", erro);
    res.status(500).json({ erro: "Não foi possível criar o pedido. Tente novamente." });
  }
});

// Consulta pública de status (retorna apenas resumo seguro para acompanhamento)
router.get("/:id", (req, res) => {
  const pedido = db.getPedidos().find((p) => p.id === req.params.id);
  if (!pedido) return res.status(404).json({ erro: "Pedido não encontrado." });
  res.json(pedidoParaPublico(pedido));
});

// Webhook do Mercado Pago: valida assinatura (se MP_WEBHOOK_SECRET configurado),
// confere valor/moeda e evita regressão de status ou notificações duplicadas.
router.post("/webhook", limitarWebhookMp, async (req, res) => {
  try {
    const paymentId = req.query["data.id"] || req.body?.data?.id;
    const tipo = req.query.type || req.body?.type;

    if (tipo === "payment" && paymentId) {
      if (!validarAssinaturaMercadoPago(req, paymentId)) {
        console.warn("[MercadoPago] Webhook rejeitado por assinatura inválida.");
        return res.sendStatus(401);
      }

      const payment = new Payment(mpClient);
      const info = await payment.get({ id: paymentId });
      const pedidoId = info.external_reference;

      const statusMap = {
        approved: "pago",
        pending: "aguardando_pagamento",
        in_process: "aguardando_pagamento",
        authorized: "aguardando_pagamento",
        rejected: "pagamento_recusado",
        cancelled: "pagamento_recusado",
        refunded: "pagamento_recusado",
        charged_back: "pagamento_recusado",
      };
      const novoStatus = statusMap[info.status];

      if (pedidoId && novoStatus) {
        let deveNotificarCozinha = false;
        let pedidoAtualizado = null;

        pedidoAtualizado = db.atualizarPedido(pedidoId, (p) => {
          // Nunca sobrescreve pedido em dinheiro via webhook do MP.
          if (p.formaPagamento === "dinheiro") return false;

          if (novoStatus === "pago") {
            // Valida moeda e valor pago antes de confirmar o pedido.
            const valorPago = Number(info.transaction_amount || 0);
            if (info.currency_id && info.currency_id !== "BRL") {
              console.warn(`[MercadoPago] Moeda divergente no pagamento ${paymentId}: ${info.currency_id}`);
              return false;
            }
            if (valorPago + 0.01 < Number(p.total || 0)) {
              console.warn(
                `[MercadoPago] Valor pago (${valorPago}) menor que total do pedido ${pedidoId} (${p.total}).`
              );
              return false;
            }

            // Impede regressão de status (ex: em_preparo -> pago) e duplicidade na cozinha.
            if (p.status !== "aguardando_pagamento") {
              return false;
            }

            p.status = "pago";
            p.mpPaymentId = paymentId;
            if (!p.telegram?.cozinha) deveNotificarCozinha = true;
            return true;
          }

          // Só aplica aguardando_pagamento ou pagamento_recusado se ainda não avançou na cozinha.
          if (p.status === "aguardando_pagamento") {
            p.status = novoStatus;
            p.mpPaymentId = paymentId;
            return true;
          }
          return false;
        });

        if (deveNotificarCozinha && pedidoAtualizado) {
          const referencia = await notificarCozinha(pedidoAtualizado);
          if (referencia) {
            db.atualizarPedido(pedidoId, (p) => {
              p.telegram = { ...(p.telegram || {}), cozinha: referencia };
            });
          }
        }
      }
    }
    res.sendStatus(200);
  } catch (erro) {
    console.error("Erro no webhook do Mercado Pago:", erro);
    res.sendStatus(200); // sempre 200 para o MP não ficar reenviando indefinidamente
  }
});

// Admin: lista pedidos (mais recentes primeiro), com filtros opcionais:
//   ?periodo=hoje|7dias|30dias|todos
//   ?data=AAAA-MM-DD (sobrescreve periodo)
//   ?status=aguardando_pagamento|pago|em_preparo|saiu_para_entrega|entregue|pagamento_recusado
router.get("/", exigirAdmin, (req, res) => {
  const { periodo, data, status } = req.query;
  let pedidos = db.getPedidos().slice().reverse();

  if (typeof data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data)) {
    pedidos = pedidos.filter((p) => p.criadoEm && formatarDataLocal(new Date(p.criadoEm)) === data);
  } else if (periodo === "hoje") {
    const hoje = formatarDataLocal(new Date());
    pedidos = pedidos.filter((p) => p.criadoEm && formatarDataLocal(new Date(p.criadoEm)) === hoje);
  } else if (periodo === "7dias" || periodo === "30dias") {
    const dias = periodo === "7dias" ? 7 : 30;
    const limite = new Date();
    limite.setDate(limite.getDate() - (dias - 1));
    const dataInicio = formatarDataLocal(limite);
    pedidos = pedidos.filter((p) => p.criadoEm && formatarDataLocal(new Date(p.criadoEm)) >= dataInicio);
  }

  if (typeof status === "string" && status && status !== "todos") {
    pedidos = pedidos.filter((p) => p.status === status);
  }

  res.json(pedidos);
});

// Admin: atualiza status do pedido manualmente
router.put("/:id/status", exigirAdmin, async (req, res) => {
  const { status } = req.body || {};
  try {
    const pedido = await atualizarStatusPedido(req.params.id, status, { origem: "admin" });
    res.json(pedido);
  } catch (erro) {
    if (erro instanceof ErroStatusPedido) {
      return res.status(erro.message === "Pedido não encontrado." ? 404 : 400).json({ erro: erro.message });
    }
    console.error("Erro ao atualizar status do pedido:", erro);
    res.status(500).json({ erro: "Não foi possível atualizar o status." });
  }
});

module.exports = router;
