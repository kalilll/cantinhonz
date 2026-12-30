// Página de checkout: usa as funções compartilhadas de carrinho.js
// (CHAVE_CARRINHO, formatarPreco, escapeHtml, lerCarrinho, PRODUTOS_CARRINHO).
// A taxa de entrega é sempre calculada por distância (km) no servidor.

const areaErro = document.getElementById("area-erro");
const listaResumo = document.getElementById("lista-resumo");
const resumoTotal = document.getElementById("resumo-total");
const botaoPagar = document.getElementById("botao-pagar");
const linhaTaxaEntrega = document.getElementById("linha-taxa-entrega");
const valorTaxaEntrega = document.getElementById("valor-taxa-entrega");
const statusFreteDistancia = document.getElementById("status-frete-distancia");
const campoRua = document.getElementById("rua");
const campoNumero = document.getElementById("numero");
const campoBairro2 = document.getElementById("bairro2");
const campoCep = document.getElementById("cep");
const statusCep = document.getElementById("status-cep");
const campoComplemento = document.getElementById("complemento");
const campoTelefone = document.getElementById("telefone");
const statusWhatsappCardapio = document.getElementById("status-whatsapp-cardapio");
const blocoTroco = document.getElementById("bloco-troco");
const campoTrocoPara = document.getElementById("troco-para");
const valorTrocoCalculado = document.getElementById("valor-troco-calculado");

let carrinho = lerCarrinho();
let freteCalculado = null; // { distanciaKm, taxa, dentroDoRaio }
let totalAtual = 0;
let timeoutCalculoFrete = null;
let timeoutBuscaCep = null;
let timeoutVerificarWhatsapp = null;
let seqFrete = 0;
let seqCep = 0;
let seqWhatsapp = 0;
let jaInscritoWhatsapp = false;
let dadosLocalizacao = null;

function nomeEPrecoItem(item) {
  if (item.tipo === "monte") {
    return { nome: item.nome, preco: item.precoUnitario };
  }
  const produto = PRODUTOS_CARRINHO.find((p) => p.id === item.id);
  return produto ? { nome: produto.nome, preco: produto.preco } : null;
}

function formaPagamentoSelecionada() {
  return document.querySelector('input[name="forma-pagamento"]:checked')?.value || "online";
}

function renderizarResumo() {
  carrinho = lerCarrinho();
  const itensValidos = carrinho
    .map((item) => ({ item, info: nomeEPrecoItem(item) }))
    .filter((x) => Boolean(x.info));

  if (itensValidos.length === 0) {
    areaErro.innerHTML = `<div class="aviso-erro">Sua comanda está vazia. <a href="index.html">Volte ao cardápio</a> para montar sua quentinha.</div>`;
    botaoPagar.disabled = true;
    listaResumo.innerHTML = "";
    linhaTaxaEntrega.style.display = "none";
    resumoTotal.textContent = formatarPreco(0);
    return;
  }

  let total = 0;
  listaResumo.innerHTML = itensValidos
    .map(({ item, info }) => {
      const subtotal = info.preco * item.quantidade;
      total += subtotal;
      return `<div class="item-carrinho">
      <div class="nome-item">${item.quantidade}× ${escapeHtml(info.nome)}</div>
      <div class="preco-item">${formatarPreco(subtotal)}</div>
    </div>`;
    })
    .join("");

  let taxaEntrega = 0;
  if (freteCalculado?.dentroDoRaio) {
    taxaEntrega = freteCalculado.taxa;
  }

  if (taxaEntrega > 0) {
    linhaTaxaEntrega.style.display = "flex";
    valorTaxaEntrega.textContent = formatarPreco(taxaEntrega);
    total += taxaEntrega;
  } else {
    linhaTaxaEntrega.style.display = "none";
  }

  totalAtual = total;
  resumoTotal.textContent = formatarPreco(total);
  atualizarTroco();
}

// ---- Busca de endereço por CEP (ViaCEP) ----
function formatarCep(valor) {
  const digitos = valor.replace(/\D/g, "").slice(0, 8);
  return digitos.length > 5 ? `${digitos.slice(0, 5)}-${digitos.slice(5)}` : digitos;
}

async function buscarEnderecoPorCep(cep) {
  const seq = ++seqCep;
  try {
    const resp = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    const dados = await resp.json();
    if (seq !== seqCep) return;

    if (!resp.ok || dados.erro) {
      statusCep.innerHTML = `<span style="color:var(--tijolo);">CEP não encontrado — preencha o endereço manualmente.</span>`;
      return;
    }

    if (dados.logradouro) campoRua.value = dados.logradouro;
    if (dados.bairro) campoBairro2.value = dados.bairro;

    dadosLocalizacao = { cidade: dados.localidade || "", uf: dados.uf || "" };
    statusCep.innerHTML = `<span style="color:var(--verde-mata);">Endereço encontrado — confira e ajuste se precisar.</span>`;
    agendarCalculoFrete();
    renderizarResumo();
  } catch {
    if (seq !== seqCep) return;
    statusCep.innerHTML = `<span style="color:var(--tijolo);">Não foi possível buscar o CEP agora — preencha manualmente.</span>`;
  }
}

campoCep.addEventListener("input", () => {
  campoCep.value = formatarCep(campoCep.value);
  clearTimeout(timeoutBuscaCep);
  dadosLocalizacao = null;

  const digitos = campoCep.value.replace(/\D/g, "");
  if (digitos.length !== 8) {
    statusCep.innerHTML = "";
    return;
  }
  statusCep.innerHTML = `<span style="color:#8c8672;">Buscando endereço...</span>`;
  timeoutBuscaCep = setTimeout(() => buscarEnderecoPorCep(digitos), 500);
});

// ---- Inscrição no cardápio diário do WhatsApp ----
function renderizarCheckboxWhatsapp() {
  if (jaInscritoWhatsapp) {
    statusWhatsappCardapio.innerHTML = `<span style="color:var(--verde-mata);">✅ Você já recebe o cardápio diário no WhatsApp.</span>`;
    return;
  }
  statusWhatsappCardapio.innerHTML = `
    <label style="display:flex; align-items:center; gap:6px; cursor:pointer;">
      <input type="checkbox" id="quero-cardapio-whatsapp" style="width:auto;">
      Quero receber o cardápio do dia no WhatsApp
    </label>
  `;
}

async function verificarInscricaoWhatsapp(telefone) {
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length < 10) return;
  const seq = ++seqWhatsapp;
  try {
    const resp = await fetch(`/api/whatsapp-cardapio/verificar?numero=${encodeURIComponent(digitos)}`);
    if (!resp.ok) throw new Error();
    const dados = await resp.json();
    if (seq !== seqWhatsapp) return;
    jaInscritoWhatsapp = !!dados.inscrito;
  } catch {
    if (seq !== seqWhatsapp) return;
    jaInscritoWhatsapp = false;
  }
  renderizarCheckboxWhatsapp();
}

campoTelefone.addEventListener("input", () => {
  clearTimeout(timeoutVerificarWhatsapp);
  jaInscritoWhatsapp = false;
  timeoutVerificarWhatsapp = setTimeout(() => verificarInscricaoWhatsapp(campoTelefone.value), 600);
});

// ---- Sugestões de endereço enquanto digita (Google Places Autocomplete) ----
function carregarPlacesAutocomplete(chave, coordenadasRestaurante) {
  if (!chave || window.google?.maps?.places) return;

  window.iniciarAutocompleteEndereco = () => {
    const autocomplete = new google.maps.places.Autocomplete(campoRua, {
      componentRestrictions: { country: "br" },
      fields: ["address_components"],
      types: ["address"],
    });

    if (coordenadasRestaurante) {
      const { lat, lng } = coordenadasRestaurante;
      const margem = 1.5;
      autocomplete.setBounds(
        new google.maps.LatLngBounds(
          { lat: lat - margem, lng: lng - margem },
          { lat: lat + margem, lng: lng + margem }
        )
      );
    }

    autocomplete.addListener("place_changed", () => {
      const place = autocomplete.getPlace();
      const componentes = place?.address_components || [];
      const pegar = (tipo, curto) =>
        componentes.find((c) => c.types.includes(tipo))?.[curto ? "short_name" : "long_name"] || "";

      const rua = pegar("route");
      const numero = pegar("street_number");
      const bairroEncontrado = pegar("sublocality_level_1") || pegar("sublocality") || pegar("neighborhood");
      const cidade = pegar("administrative_area_level_2") || pegar("locality");
      const uf = pegar("administrative_area_level_1", true);
      const cep = pegar("postal_code");

      if (rua) campoRua.value = rua;
      if (numero) campoNumero.value = numero;
      if (cep) campoCep.value = formatarCep(cep);
      if (bairroEncontrado) campoBairro2.value = bairroEncontrado;

      if (cidade || uf) dadosLocalizacao = { cidade, uf };
      agendarCalculoFrete();
      renderizarResumo();
    });
  };

  const script = document.createElement("script");
  script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(chave)}&libraries=places&language=pt-BR&region=BR&loading=async&callback=iniciarAutocompleteEndereco`;
  script.async = true;
  document.head.appendChild(script);
}

// ---- Cálculo de entrega por distância (km) ----
function agendarCalculoFrete() {
  clearTimeout(timeoutCalculoFrete);
  seqFrete += 1;
  // Limpa imediatamente o frete anterior ao editar o endereço para não usar
  // um resultado obsoleto (ex.: bloquear um endereço corrigido).
  freteCalculado = null;
  renderizarResumo();

  const rua = campoRua.value.trim();
  const bairro2 = campoBairro2.value.trim();
  const numero = campoNumero.value.trim();

  if (rua.length < 3 || !numero) {
    statusFreteDistancia.innerHTML = "";
    return;
  }

  statusFreteDistancia.innerHTML = `<span style="color:#8c8672;">Calculando taxa de entrega...</span>`;
  const seqAtual = seqFrete;
  timeoutCalculoFrete = setTimeout(() => calcularFreteDistancia(rua, numero, bairro2, seqAtual), 900);
}

async function calcularFreteDistancia(rua, numero, bairro2, seq) {
  try {
    const resp = await fetch("/api/frete/calcular", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rua,
        numero,
        bairro: bairro2,
        cidade: dadosLocalizacao?.cidade,
        uf: dadosLocalizacao?.uf,
      }),
    });
    const dados = await resp.json();
    if (seq !== seqFrete) return;

    if (!resp.ok) {
      freteCalculado = null;
      statusFreteDistancia.innerHTML = `<span style="color:var(--tijolo);">${escapeHtml(dados.erro || "Não foi possível calcular a taxa.")}</span>`;
      renderizarResumo();
      return;
    }

    freteCalculado = dados;
    if (!dados.dentroDoRaio) {
      statusFreteDistancia.innerHTML = `<span style="color:var(--tijolo);">Esse endereço está fora da nossa área de entrega (${escapeHtml(dados.distanciaKm)} km).</span>`;
    } else {
      statusFreteDistancia.innerHTML = `<span style="color:var(--verde-mata);">📏 ${escapeHtml(dados.distanciaKm)} km — taxa de entrega: ${formatarPreco(dados.taxa)}</span>`;
    }
    renderizarResumo();
  } catch {
    if (seq !== seqFrete) return;
    freteCalculado = null;
    statusFreteDistancia.innerHTML = `<span style="color:var(--tijolo);">Não foi possível calcular a taxa agora.</span>`;
  }
}

campoRua.addEventListener("input", agendarCalculoFrete);
campoNumero.addEventListener("input", agendarCalculoFrete);
campoBairro2.addEventListener("input", agendarCalculoFrete);

// ---- Forma de pagamento (online x dinheiro) ----
function atualizarTroco() {
  const valorInformado = Number(campoTrocoPara.value);
  if (!campoTrocoPara.value || valorInformado <= 0) {
    valorTrocoCalculado.textContent = "";
    return;
  }
  if (valorInformado < totalAtual) {
    valorTrocoCalculado.innerHTML = `<span style="color:var(--tijolo);">O valor informado é menor que o total do pedido.</span>`;
    return;
  }
  const troco = valorInformado - totalAtual;
  valorTrocoCalculado.textContent = `Troco: ${formatarPreco(troco)}`;
}

document.querySelectorAll('input[name="forma-pagamento"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    const dinheiro = formaPagamentoSelecionada() === "dinheiro";
    blocoTroco.style.display = dinheiro ? "block" : "none";
    botaoPagar.textContent = dinheiro ? "Confirmar pedido (pagar na entrega)" : "Ir para pagamento (Pix / Cartão)";
  });
});

campoTrocoPara.addEventListener("input", atualizarTroco);

async function carregarResumo() {
  await carregarProdutosParaCarrinho();

  try {
    const resp = await fetch("/api/frete");
    const dados = await resp.json();
    carregarPlacesAutocomplete(dados.googleMapsBrowserKey, dados.coordenadasRestaurante);
  } catch {
    // Segue sem autocomplete se a chamada falhar
  }

  renderizarResumo();

  // Exibe o aviso de erro de pagamento depois do renderizarResumo para não ser sobrescrito
  const params = new URLSearchParams(window.location.search);
  if (params.get("erro") === "pagamento" && lerCarrinho().length > 0) {
    areaErro.innerHTML = `<div class="aviso-erro">O pagamento não foi concluído. Revise os dados e tente novamente.</div>`;
  }
}

document.getElementById("formulario-checkout").addEventListener("submit", async (e) => {
  e.preventDefault();
  areaErro.innerHTML = "";

  if (freteCalculado && !freteCalculado.dentroDoRaio) {
    areaErro.innerHTML = `<div class="aviso-erro">Esse endereço está fora da nossa área de entrega.</div>`;
    return;
  }

  const formaPagamento = formaPagamentoSelecionada();
  if (formaPagamento === "dinheiro" && campoTrocoPara.value && Number(campoTrocoPara.value) < totalAtual) {
    areaErro.innerHTML = `<div class="aviso-erro">O valor informado para troco é menor que o total do pedido.</div>`;
    return;
  }

  const textoBotaoOriginal = botaoPagar.textContent;
  botaoPagar.disabled = true;
  botaoPagar.textContent = formaPagamento === "dinheiro" ? "Confirmando pedido..." : "Preparando pagamento...";

  const cliente = {
    nome: document.getElementById("nome").value.trim(),
    telefone: document.getElementById("telefone").value.trim(),
    cep: campoCep.value.trim(),
    rua: campoRua.value.trim(),
    numero: campoNumero.value.trim(),
    bairroTexto: campoBairro2.value.trim(),
    complemento: campoComplemento.value.trim(),
    referencia: document.getElementById("referencia").value.trim(),
    observacoes: document.getElementById("observacoes").value.trim(),
    formaPagamento,
    receberCardapioWhatsapp: document.getElementById("quero-cardapio-whatsapp")?.checked || false,
  };
  if (dadosLocalizacao) {
    cliente.cidade = dadosLocalizacao.cidade;
    cliente.uf = dadosLocalizacao.uf;
  }
  if (formaPagamento === "dinheiro" && campoTrocoPara.value) {
    cliente.trocoPara = Number(campoTrocoPara.value);
  }

  try {
    const resp = await fetch("/api/pedidos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itens: lerCarrinho(), cliente }),
    });
    const dados = await resp.json();

    if (!resp.ok) {
      throw new Error(dados.erro || "Não foi possível criar o pedido.");
    }

    localStorage.setItem("quentinhas_ultimo_pedido", dados.pedidoId);

    if (formaPagamento === "dinheiro") {
      // Pedido em dinheiro já foi confirmado: limpa o carrinho agora.
      localStorage.removeItem(CHAVE_CARRINHO);
      window.location.href = `pedido-confirmado.html?id=${encodeURIComponent(dados.pedidoId)}`;
    } else {
      // No pagamento online, mantém o carrinho até a confirmação (pedido-confirmado.html)
      // para não perder os itens se o cliente voltar ou o pagamento falhar.
      window.location.href = dados.linkPagamento;
    }
  } catch (erro) {
    areaErro.innerHTML = `<div class="aviso-erro">${escapeHtml(erro.message)}</div>`;
    botaoPagar.disabled = false;
    botaoPagar.textContent = textoBotaoOriginal;
  }
});

carregarResumo();
