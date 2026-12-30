// Geocodifica um endereço (transforma texto em coordenadas) usando a
// Geocoding API do Google Maps Platform, e calcula a distância até o
// restaurante usando a fórmula de Haversine (distância em linha reta).

const RAIO_TERRA_KM = 6371;
const GOOGLE_GEOCODING_URL = "https://maps.googleapis.com/maps/api/geocode/json";

// Cache simples em memória (TTL de 10 min, máx. 500 endereços) para evitar
// cobrar a Geocoding API duas vezes seguidas para o mesmo endereço (prévia no
// checkout + confirmação do pedido).
const CACHE_GEO = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRADAS = 500;

function paraRadianos(graus) {
  return (graus * Math.PI) / 180;
}

function distanciaEmLinhaReta(lat1, lng1, lat2, lng2) {
  const dLat = paraRadianos(lat2 - lat1);
  const dLng = paraRadianos(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(paraRadianos(lat1)) * Math.cos(paraRadianos(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return RAIO_TERRA_KM * c;
}

class ErroGeocodificacao extends Error {}

// Monta o texto de busca usado na geocodificação a partir dos campos separados
// do endereço. Evita duplicar "Brasil" quando cidadeReferencia já inclui país.
function montarQueryEndereco({ rua, numero, bairro, cidade, uf, cidadeReferencia }) {
  const logradouro = [rua, numero].map((v) => String(v || "").trim()).filter(Boolean).join(", ");
  const partes = [logradouro, String(bairro || "").trim()];

  if (cidade && String(cidade).trim()) {
    partes.push(String(cidade).trim());
    if (uf && String(uf).trim()) partes.push(String(uf).trim());
    partes.push("Brasil");
  } else if (cidadeReferencia && String(cidadeReferencia).trim()) {
    const ref = String(cidadeReferencia).trim();
    partes.push(ref);
    if (!/brasil$/i.test(ref)) partes.push("Brasil");
  } else {
    partes.push("Brasil");
  }

  return partes.filter(Boolean).join(", ");
}

async function geocodificarEndereco(enderecoTexto, coordenadasRestaurante) {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    throw new ErroGeocodificacao(
      "Geocodificação não configurada no servidor (GOOGLE_MAPS_API_KEY ausente). Contate o restaurante."
    );
  }

  const chaveCache = `${enderecoTexto.toLowerCase()}|${coordenadasRestaurante?.lat ?? ""},${coordenadasRestaurante?.lng ?? ""}`;
  const emCache = CACHE_GEO.get(chaveCache);
  if (emCache && Date.now() < emCache.expiraEm) {
    return emCache.valor;
  }

  const params = new URLSearchParams({
    address: enderecoTexto,
    key: apiKey,
    region: "br",
    components: "country:BR",
    language: "pt-BR",
  });

  if (coordenadasRestaurante) {
    const { lat, lng } = coordenadasRestaurante;
    const margem = 1.5;
    params.set("bounds", `${lat - margem},${lng - margem}|${lat + margem},${lng + margem}`);
  }

  const url = `${GOOGLE_GEOCODING_URL}?${params.toString()}`;

  let resp;
  try {
    resp = await fetch(url);
  } catch {
    throw new ErroGeocodificacao("Não foi possível verificar o endereço agora. Tente novamente em instantes.");
  }

  if (!resp.ok) {
    throw new ErroGeocodificacao("Não foi possível verificar o endereço agora. Tente novamente em instantes.");
  }

  const dados = await resp.json();

  if (dados.status === "ZERO_RESULTS") {
    throw new ErroGeocodificacao(
      "Não conseguimos localizar esse endereço dentro da nossa área de entrega. Confira se a rua, o número e o bairro estão certos."
    );
  }
  if (dados.status !== "OK") {
    console.error("Erro na Geocoding API do Google:", dados.status, dados.error_message || "");
    throw new ErroGeocodificacao("Não foi possível verificar o endereço agora. Tente novamente em instantes.");
  }

  const resultado = dados.results[0];
  const { lat, lng } = resultado.geometry.location;
  const valor = { lat, lng, enderecoEncontrado: resultado.formatted_address };

  if (CACHE_GEO.size >= CACHE_MAX_ENTRADAS) {
    const primeiraChave = CACHE_GEO.keys().next().value;
    if (primeiraChave !== undefined) CACHE_GEO.delete(primeiraChave);
  }
  CACHE_GEO.set(chaveCache, { valor, expiraEm: Date.now() + CACHE_TTL_MS });

  return valor;
}

async function calcularFretePorEndereco(origemEndereco, configDistancia) {
  const { coordenadasRestaurante, taxaBase, precoPorKm, fatorRota, raioMaximoKm } = configDistancia || {};

  if (
    !coordenadasRestaurante ||
    !Number.isFinite(Number(coordenadasRestaurante.lat)) ||
    !Number.isFinite(Number(coordenadasRestaurante.lng))
  ) {
    throw new ErroGeocodificacao("Coordenadas do restaurante não configuradas. Contate o restaurante.");
  }

  const enderecoTexto =
    typeof origemEndereco === "string" ? origemEndereco : montarQueryEndereco(origemEndereco);

  const geo = await geocodificarEndereco(enderecoTexto, coordenadasRestaurante);
  const distanciaReta = distanciaEmLinhaReta(
    Number(coordenadasRestaurante.lat),
    Number(coordenadasRestaurante.lng),
    geo.lat,
    geo.lng
  );
  const fator = Number.isFinite(Number(fatorRota)) && Number(fatorRota) > 0 ? Number(fatorRota) : 1;
  const distanciaKm = Number((distanciaReta * fator).toFixed(2));

  const LIMITE_SANIDADE_KM = 150;
  if (distanciaKm > LIMITE_SANIDADE_KM) {
    throw new ErroGeocodificacao(
      "Não conseguimos confirmar esse endereço direito. Revise a rua e o número, ou entre em contato com o restaurante."
    );
  }

  const raioMax = Number.isFinite(Number(raioMaximoKm)) && Number(raioMaximoKm) > 0 ? Number(raioMaximoKm) : null;
  const base = Number.isFinite(Number(taxaBase)) && Number(taxaBase) >= 0 ? Number(taxaBase) : 0;
  const porKm = Number.isFinite(Number(precoPorKm)) && Number(precoPorKm) >= 0 ? Number(precoPorKm) : 0;

  const dentroDoRaio = !raioMax || distanciaKm <= raioMax;
  const taxa = dentroDoRaio ? Number((base + distanciaKm * porKm).toFixed(2)) : null;

  return {
    distanciaKm,
    taxa,
    dentroDoRaio,
    lat: geo.lat,
    lng: geo.lng,
    enderecoEncontrado: geo.enderecoEncontrado,
  };
}

function gerarLinkGoogleMaps(lat, lng) {
  if (typeof lat !== "number" || typeof lng !== "number" || Number.isNaN(lat) || Number.isNaN(lng)) {
    return null;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

module.exports = {
  distanciaEmLinhaReta,
  geocodificarEndereco,
  calcularFretePorEndereco,
  montarQueryEndereco,
  gerarLinkGoogleMaps,
  ErroGeocodificacao,
};
