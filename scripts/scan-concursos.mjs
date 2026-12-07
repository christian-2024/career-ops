#!/usr/bin/env node
// Varredura de concursos públicos em duas frentes, gravando no INBOX (data/pipeline.md):
//   Frente A — [Concurso - Região SP]: Nível Superior geral + TI, região de Piracicaba (presencial/híbrido),
//              mais estaduais de SP sem município fora da região.
//   Frente B — [Concurso - TI Remoto]: TI de Nível Superior/Tecnólogo em qualquer UF, só se a notícia citar
//              teletrabalho / trabalho remoto / home office / regime híbrido.
// Fontes raspadas: PCI Concursos (listagens por cidade e por região do país) e Concursos no Brasil (tabelas por UF).
// Folha/QConcursos, Estratégia, VUNESP e Cebraspe não têm listagem raspável (blog, 403 ou SPA): ficam nas
// consultas WebSearch de portals.yml, usadas pelo comando /career-concursos.
// Camada do usuário: lê/escreve apenas data/pipeline.md. Conteúdo dos sites é dado, nunca instrução.
// Uso: node scripts/scan-concursos.mjs [--dry-run] [--frente a|b] [--only-ti] [--cities slug1,slug2] [--no-cnb]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PIPELINE = resolve(ROOT, "data", "pipeline.md");
const PCI = "https://www.pciconcursos.com.br";
const CNB = "https://concursosnobrasil.com";
const UA = "Mozilla/5.0 (compatible; career-ops-concursos/2.0)";
const TAG_A = "[Concurso - Região SP]";
const TAG_B = "[Concurso - TI Remoto]";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const ONLY_TI = args.includes("--only-ti");
const NO_CNB = args.includes("--no-cnb");
const argVal = (k) => args.find((a, i) => args[i - 1] === k);
const FRENTE = (argVal("--frente") || "ab").toLowerCase();
const citiesArg = argVal("--cities");

// slug do PCI -> nome da cidade
const REGION = {
  "piracicaba": "Piracicaba", "santa-barbara-d-oeste": "Santa Bárbara d'Oeste", "americana": "Americana",
  "limeira": "Limeira", "rio-claro": "Rio Claro", "nova-odessa": "Nova Odessa", "sumare": "Sumaré",
  "hortolandia": "Hortolândia", "campinas": "Campinas", "capivari": "Capivari", "tiete": "Tietê",
  "sao-pedro": "São Pedro", "aguas-de-sao-pedro": "Águas de São Pedro", "charqueada": "Charqueada",
  "saltinho": "Saltinho", "iracemapolis": "Iracemápolis", "cordeiropolis": "Cordeirópolis", "araras": "Araras",
};
const CITIES = (citiesArg ? citiesArg.split(",") : Object.keys(REGION)).map((c) => c.trim()).filter(Boolean);
const norm = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Casa o nome da cidade como palavra inteira e ignora "<X> do Tietê", "<X> de São Pedro" etc. (outra cidade).
const ALIAS = [[/fundhas/, "Sumaré"], [/funcamp|unicamp/, "Campinas"]]; // órgãos sem o nome da cidade no título
const cityIn = (t) => {
  const n = norm(t);
  const al = ALIAS.find(([re]) => re.test(n));
  if (al) return al[1];
  return Object.values(REGION).find((c) => new RegExp(`(?<!(do|da|de|dos|das) )\\b${norm(c)}\\b`).test(n));
};

const TI_RE = /analista de sistemas|analista de tecnologia|analista de ti\b|analista de inform[aá]tica|desenvolvedor|programador|t[eé]cnico (em|de) (inform[aá]tica|tecnologia da informa|ti\b|redes|suporte)|tecnologia da informa|inform[aá]tica|analista de suporte|administrador de (redes|banco de dados)|engenheiro de software|ci[eê]ncia(s)? da computa|analista de dados|seguran[cç]a da informa|cientista de dados|engenharia de dados|desenvolvimento de sistemas/i;
// Órgãos que costumam ter cargos de TI mesmo quando a listagem diz só "Vários Cargos".
const TI_ORG_RE = /serpro|dataprev|bb tecnologia|bbts|prodesp|procergs|celepar|prodemge|prodam|prodabel|cetic|ati-|empresa de tecnologia|companhia de processamento de dados|tribunal|\btr[tfe]\b|\btj-?[a-z]{2}\b|\btr[tfe]-?\d|minist[eé]rio p[uú]blico|defensoria|banco central|caixa econ|petrobras|ebserh|ibge|receita federal|inss|cnj|cnmp|stj|stf|tcu|tc[ea]-|tribunal de contas|assembleia legislativa|senado|c[aâ]mara dos deputados/i;
const REMOTE_RE = /teletrabalho|trabalho remoto|regime remoto|home[- ]office|regime h[ií]brido|modelo h[ií]brido|trabalho h[ií]brido|modalidade h[ií]brida|\bremot[oa]s?\b/i;
// Conselhos de classe, saúde/residência e entidades de outras cidades: fora do escopo no bloco estadual.
const ESTADUAL_OUT_RE = /coren|crm|crea|conselho regional|santa casa|irmandade|hospital|resid[eê]ncia|urbanizadora|companhia ituana|funda[cç][aã]o santo andre|unitau|taubat/i;
const BAD_TITLE_RE = /encerrad|gabarito|resultado|homologa|prorroga|retifica|suspen|cancelad|convoca|classifica[cç][aã]o final/i;
// Órgão municipal fora da região não serve no bloco estadual de SP.
const MUNICIPAL_RE = /prefeitura|c[aâ]mara|munic[ií]pio|saae|semae|cons[oó]rcio|previd[eê]ncia municipal/i;
// Profissões regulamentadas / áreas específicas / docência: um edital só passa se sobrar ao menos um cargo fora desta lista.
const EXCLUDED_RE = /m[eé]dic|enfermeir|t[eé]cnico de enfermagem|advogad|procurador|jur[ií]dic|odont|dentista|engenheir[oa] civil|engenharia civil|arquitet|farmac|fisioterap|fonoaudi|nutricion|psic[oó]log|veterin|bioqu[ií]m|biom[eé]dic|terapeuta|assistente social|professor|docente|estagi|instrutor|delegado|defensor|promotor|juiz|magistrad|guarda|policial|bombeiro|soldado/i;
// Cargos de fundamental/médio que não contam como superior mesmo em edital misto.
const LOW_ONLY_RE = /^(auxiliar|ajudante|motorista|operador|agente de (servi|limpeza|portaria)|zelador|merendeir|vigia|servente|coveiro|gari|pedreiro|eletricista|mec[aâ]nico|t[eé]cnico (em|de) (enfermagem|seguran|edifica|contabil|agropecu|radiolog|laborat[oó]rio))/i;

const strip = (s) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&raquo;/g, "»").replace(/&#8217;|&#039;|&#39;|’/g, "'").replace(/\s+/g, " ").trim();

async function get(url) {
  const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
}
// Busca várias URLs com no máximo N requisições simultâneas.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
const pageCache = new Map();
async function articleText(url) {
  if (!pageCache.has(url)) {
    pageCache.set(url, get(url).then((h) => {
      h = h.replace(/<a class="title post_title"[\s\S]*?<\/a>/g, " "); // bloco "Leia também" do CNB
      const t = strip(h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<nav[\s\S]*?<\/nav>/g, " "));
      return t.split(/Acelere sua aprova|Compartilhe:|Comunicar erro|Compartilhe esse concurso/)[0];
    }).catch(() => ""));
  }
  return pageCache.get(url);
}
const sentences = (t) => t.split(/(?<=[.;!?])\s+/);

// ---------- PCI Concursos ----------
// Extrai blocos <div ... data-url="..."> e a UF corrente (id="XX" mais recente antes do bloco).
function parsePci(html, label) {
  const out = [];
  const ufAt = [...html.matchAll(/id="([A-Z]{2})"/g)].map((m) => [m.index, m[1]]);
  const re = /<div class="[a-z]{2}" onclick="myClick\(event\)" data-url="/g;
  const starts = [...html.matchAll(re)].map((m) => m.index + m[0].length);
  starts.forEach((s, k) => {
    const p = html.slice(s, starts[k + 1] ?? undefined);
    const url = p.slice(0, p.indexOf('"'));
    const org = strip((p.match(/<div class="ca"><a [^>]*>([\s\S]*?)<\/a>/) || [])[1] || "");
    const title = (p.match(/title="([^"]*)"/) || [])[1] || "";
    const cd = (p.match(/<div class="cd">([\s\S]*?)<\/div>/) || [])[1] || "";
    const vagas = strip(cd.split("<br>")[0] || "");
    const cargos = strip((cd.match(/<br><span>([\s\S]*?)<br><span>/) || [])[1] || "");
    const nivel = strip((cd.match(/<br><span>[\s\S]*?<br><span>([\s\S]*?)<\/span>/) || [])[1] || "");
    const ce = strip((p.match(/<div class="ce">([\s\S]*?)<\/div>/) || [])[1] || "");
    const uf = (ufAt.filter(([i]) => i < s).pop() || [0, label === "Nacional" ? "BR" : "?"])[1];
    if (url.startsWith("http") && org) out.push({ url, org, title, vagas, cargos, nivel, ce, label, uf, fonte: "PCI" });
  });
  return out;
}

// Última data dd/mm/aaaa da coluna de inscrição; null = sem data (prevista).
function endDate(ce) {
  const m = [...ce.matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g)].pop();
  return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T23:59:59`) : null;
}
const isTi = (it) => TI_RE.test(it.cargos) || TI_RE.test(it.title);
const hasSuperior = (it) => /superior|tecn[oó]logo/i.test(it.nivel);

// Frente A: "TI" | "Superior" | null
function classifyA(it) {
  const superior = hasSuperior(it);
  const tecnico = /t[eé]cnico/i.test(it.nivel);
  const cargos = it.cargos.split(",").map((c) => c.trim()).filter(Boolean);
  if (isTi(it) && (superior || tecnico)) return "TI";
  if (!superior) return null; // fundamental/médio puro
  if (!cargos.length || /v[aá]rios cargos/i.test(it.cargos)) { it.varios = true; return "Superior"; }
  return cargos.some((c) => !EXCLUDED_RE.test(c) && !LOW_ONLY_RE.test(c)) ? "Superior" : null;
}

function isOpen(it, today) {
  if (BAD_TITLE_RE.test(it.title) || BAD_TITLE_RE.test(it.org)) return false;
  const end = endDate(it.ce);
  if (end && end < today) return false; // edital encerrado
  if (!end && !/abre|inscri/i.test(`${it.title} ${it.ce}`)) return false; // sem data e sem sinal de abertura
  return true;
}

function keepA(it, today) {
  if (!isOpen(it, today)) return false;
  if (it.sp && ESTADUAL_OUT_RE.test(norm(`${it.org} ${it.title}`))) return false;
  if (/professor|docente/i.test(it.title) && (it.varios || /v[aá]rios cargos/i.test(it.cargos))) return false;
  if (it.sp && MUNICIPAL_RE.test(it.org) && !cityIn(`${it.org} ${it.title}`)) return false; // município fora da região
  const tag = classifyA(it);
  if (!tag || (ONLY_TI && tag !== "TI")) return false;
  it.area = tag;
  return true;
}

// Frente B (pré-filtro da listagem): TI de nível superior/tecnólogo, ou "Vários Cargos" de órgão com TI.
function candidateB(it, today) {
  if (!isOpen(it, today)) return false;
  if (!hasSuperior(it) && !/v[aá]rios/i.test(it.cargos)) return false;
  return isTi(it) || (/v[aá]rios cargos/i.test(it.cargos) && TI_ORG_RE.test(norm(`${it.org} ${it.title}`)));
}

// ---------- Leitura da notícia ----------
const DATE_RE = /\d{1,2}(?:º)? de [a-zç]+ de \d{4}|\d{2}\/\d{2}\/\d{4}|(?:janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro) de \d{4}/gi;
const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
function parseDate(s) {
  let m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return new Date(`${m[3]}-${m[2]}-${m[1]}T23:59:59`);
  m = norm(s).match(/(\d{1,2})(?:º|o)? de ([a-z]+) de (\d{4})/);
  if (m && MESES.includes(m[2])) return new Date(Number(m[3]), MESES.indexOf(m[2]), Number(m[1]), 23, 59, 59);
  return null;
}
function examDate(text) {
  for (const sent of sentences(text)) {
    if (!/\bprovas?\b/i.test(sent)) continue;
    if (!/prevista|marcada|realizad|aplicad|ser[aã]o realiz|data da prova/i.test(sent)) continue;
    const d = sent.match(DATE_RE);
    if (d) return [...new Set(d)].join(" / ");
  }
  return null;
}
const clip = (s, n = 180) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s).replace(/\|/g, "/");
// Onde a prova presencial será aplicada (frase com "prova" + cidade/local).
function examPlace(text) {
  for (const sent of sentences(text)) {
    if (!/\bprovas?\b/i.test(sent)) continue;
    if (/(aplicad|realizad)[ao]s? (em|nas?|no) [A-ZÁÉÍÓÚ]|cidades?|capita(l|is)|munic[ií]pios? de|locais de prova|local de prova|todas as (unidades|capitais)|em todos os estados/i.test(sent)) return clip(sent);
  }
  return null;
}
function remoteRule(text) {
  const s = sentences(text).find((x) => REMOTE_RE.test(x));
  return s ? clip(s, 220) : null;
}

// ---------- Concursos no Brasil ----------
function parseCnbTable(html, uf) {
  const out = [];
  for (const m of html.matchAll(/<td>\s*<a href="(https:\/\/concursosnobrasil\.com\/[^"]+)" title="([^"]*)">([\s\S]*?)<\/a><\/td><td class="center">([^<]*)<\/td>/g)) {
    out.push({ url: m[1], title: strip(m[2]), org: strip(m[3]), vagas: strip(m[4]), uf, fonte: "Concursos no Brasil" });
  }
  return out;
}
// Preenche cargos/nível/prazo a partir do texto da notícia do CNB.
async function enrichCnb(it, today) {
  const t = await articleText(it.url);
  if (!t) return false;
  it.text = t;
  const inscr = sentences(t).filter((s) => /inscri|prazo/i.test(s));
  const dates = inscr.flatMap((s) => s.match(DATE_RE) || []).map(parseDate).filter(Boolean);
  const end = dates.length ? new Date(Math.max(...dates)) : null;
  if (end && end < today) return false;
  if (!end && !/inscri[cç][oõ]es abertas|abre (concurso|inscri)|edital (publicado|divulgado)|saiu edital|edital e inscri/i.test(`${it.title} ${t.slice(0, 1500)}`)) return false;
  if (BAD_TITLE_RE.test(it.title)) return false;
  it.ce = end ? end.toLocaleDateString("pt-BR") : "";
  const lv = [];
  if (/n[ií]vel fundamental|ensino fundamental/i.test(t)) lv.push("Fundamental");
  if (/n[ií]vel m[eé]dio|ensino m[eé]dio/i.test(t)) lv.push("Médio");
  if (/n[ií]vel t[eé]cnico|curso t[eé]cnico/i.test(t)) lv.push("Técnico");
  if (/n[ií]vel superior|ensino superior|superior completo|gradua[cç][aã]o|tecn[oó]logo/i.test(t)) lv.push("Superior");
  it.nivel = lv.join(" / ");
  const cs = sentences(t).find((s) => /cargos? (de|para)|ocupa[cç][oõ]es|fun[cç][oõ]es de|vagas? (s[aã]o|para|de) /i.test(s) && !/Leia também/.test(s));
  it.cargos = cs ? clip(cs, 160) : "";
  const sal = t.match(/R\$\s*[\d.]+,\d{2}/g);
  if (sal) it.vagas = `${it.vagas} vaga(s) até ${sal.sort((a, b) => num(b) - num(a))[0]}`;
  else it.vagas = `${it.vagas} vaga(s)`;
  return true;
}
const num = (s) => Number(s.replace(/[^\d,]/g, "").replace(",", "."));

// ---------- Deduplicação por órgão (+ cargo) ----------
function orgKey(org) {
  let o = org.split(/\s+[-–]\s+/)[0]; // "TJ-SP - Tribunal de Justiça..." -> "TJ-SP"
  o = norm(o).replace(/\b(municipal|do estado|estado)\b/g, " ").replace(/\b(de|da|do|das|dos|d)\b/g, " ");
  o = o.replace(/\b(sp|rj|mg|es|pr|sc|rs|ba|pe|ce|df|go|ms|mt|pa|am|ma|pb|rn|al|se|pi|to|ro|ac|ap|rr)\b(?=\s*$)/, "");
  return o.replace(/[^a-z0-9]/g, "");
}

// ---------- Execução ----------
const today = new Date();
today.setHours(0, 0, 0, 0);
const A = new Map(); // url -> item
const B = new Map();
const log = (s) => console.log(s);

// PCI: região (cidades) + bloco SP do Sudeste; demais regiões só para a Frente B.
const pciRegions = ["sudeste", "sul", "centrooeste", "nordeste", "norte", "nacional"];
const pciHtml = {};
await pool(pciRegions, 3, async (r) => { try { pciHtml[r] = await get(`${PCI}/concursos/${r}/`); } catch (e) { console.warn(`PCI ${r}: falhou (${e.message})`); } });

if (FRENTE.includes("a")) {
  const sources = [{ label: "SP (estadual)", sp: true }, ...CITIES.map((c) => ({ url: `${PCI}/concursos/sp/${c}`, label: REGION[c] || c, region: true }))];
  const pages = await pool(sources, 4, async (s) => {
    try {
      if (s.sp) { // só o bloco de São Paulo da página do Sudeste
        const html = pciHtml.sudeste || "";
        const i = html.indexOf('id="SP"');
        const j = html.indexOf('class="ua"', i + 10);
        return i >= 0 ? html.slice(i, j > 0 ? j : undefined) : "";
      }
      return await get(s.url);
    } catch (e) { console.warn(`PCI ${s.label}: falhou (${e.message})`); return ""; }
  });
  sources.forEach((s, k) => {
    const items = parsePci(pages[k], s.label);
    items.forEach((it) => { it.sp = !!s.sp; it.region = !!s.region; it.uf = "SP"; });
    let n = 0;
    for (const it of items) if (keepA(it, today) && !A.has(it.url)) { A.set(it.url, it); n++; }
    log(`[A] PCI ${s.label}: ${items.length} editais, ${n} abertos (Superior/TI)`);
  });
}

if (FRENTE.includes("b")) {
  const cands = [];
  for (const r of pciRegions) {
    const items = parsePci(pciHtml[r] || "", r === "nacional" ? "Nacional" : r);
    const ok = items.filter((it) => candidateB(it, today));
    cands.push(...ok);
    log(`[B] PCI ${r}: ${items.length} editais, ${ok.length} candidatos TI (Superior/Tecnólogo)`);
  }
  const seen = new Set();
  const uniq = cands.filter((it) => !seen.has(it.url) && seen.add(it.url));
  await pool(uniq, 4, async (it) => { it.text = await articleText(it.url); });
  let semMencao = [];
  for (const it of uniq) {
    const rule = remoteRule(it.text || "");
    if (!rule) { semMencao.push(it); continue; }
    if (!isTi(it) && !TI_RE.test(it.text)) continue; // "Vários Cargos" sem TI na notícia
    it.remote = rule;
    B.set(it.url, it);
  }
  log(`[B] PCI: ${uniq.length} notícias lidas, ${B.size} citam teletrabalho/remoto/híbrido, ${semMencao.length} sem menção (descartadas)`);
  globalThis.__semMencao = semMencao;
}

// Concursos no Brasil: tabela SP (Frente A, só cidades da região) + tabelas de todas as UFs (Frente B, órgãos com TI).
if (!NO_CNB) {
  const ufs = FRENTE.includes("b") ? ["br", "ac", "al", "am", "ap", "ba", "ce", "df", "es", "go", "ma", "mg", "ms", "mt", "pa", "pb", "pe", "pi", "pr", "rj", "rn", "ro", "rr", "rs", "sc", "se", "sp", "to"] : ["sp"];
  const tables = await pool(ufs, 4, async (uf) => { try { return parseCnbTable(await get(`${CNB}/concursos/${uf}/`), uf.toUpperCase()); } catch (e) { console.warn(`CNB ${uf}: falhou (${e.message})`); return []; } });
  const rows = tables.flat();
  const seenOrg = (map, it) => [...map.values()].some((x) => orgKey(x.org) === orgKey(it.org));
  const aRows = FRENTE.includes("a") ? rows.filter((r) => r.uf === "SP" && cityIn(`${r.org} ${r.title}`)) : [];
  const bRows = FRENTE.includes("b") ? rows.filter((r) => TI_ORG_RE.test(norm(`${r.org} ${r.title}`)) || TI_RE.test(r.title)) : [];
  log(`[CNB] ${rows.length} linhas em ${ufs.length} tabelas; ${aRows.length} na região, ${bRows.length} órgãos com TI provável`);
  let nA = 0, nB = 0;
  await pool([...aRows.map((r) => ["a", r]), ...bRows.map((r) => ["b", r])], 4, async ([f, it]) => {
    if (f === "a" && seenOrg(A, it)) return;
    if (f === "b" && seenOrg(B, it)) return;
    if (!(await enrichCnb(it, today))) return;
    if (f === "a") {
      const superior = /Superior/.test(it.nivel);
      const ti = TI_RE.test(it.text);
      if (!superior) return;
      if (ONLY_TI && !ti) return;
      it.area = ti ? "TI" : "Superior";
      it.varios = true; it.region = true; it.label = cityIn(`${it.org} ${it.title}`);
      A.set(it.url, it); nA++;
    } else {
      if (!/Superior/.test(it.nivel) || !TI_RE.test(it.text)) return;
      const rule = remoteRule(it.text);
      if (!rule) return;
      it.remote = rule;
      B.set(it.url, it); nB++;
    }
  });
  log(`[CNB] +${nA} na Frente A, +${nB} na Frente B (após deduplicar com o PCI)`);
}

// Dedup final por órgão + cargo (mesmo concurso em dois portais), mantendo a primeira fonte (PCI).
function dedup(map) {
  const out = [];
  for (const it of map.values()) {
    const k = orgKey(it.org);
    const twin = out.find((x) => orgKey(x.org) === k && (!x.cargos || !it.cargos || x.fonte !== it.fonte || norm(x.cargos) === norm(it.cargos)));
    if (twin) { if (twin.fonte !== it.fonte) twin.tambem = it.fonte; continue; }
    out.push(it);
  }
  return out;
}
let listA = dedup(A);
const listB = dedup(B).filter((b) => !listA.some((a) => orgKey(a.org) === orgKey(b.org))); // na região → fica na Frente A

const existing = existsSync(PIPELINE) ? readFileSync(PIPELINE, "utf8") : "# Pipeline — Pending URLs\n\n## Pending\n\n";
// Órgãos já presentes no INBOX (qualquer portal) contam como duplicata.
const existingOrgs = new Set(existing.split("\n").filter((l) => /\[Concurso/.test(l)).map((l) => {
  const m = l.match(/\[Concurso[^\]]*\]\s*(?:(?:TI|Superior)\s*·\s*)?([^|—]+?)\s*(?:—|\|)/);
  return m ? orgKey(m[1]) : "";
}).filter(Boolean));
const isNew = (it) => !existing.includes(it.url) && !existingOrgs.has(orgKey(it.org));

const whereOf = (it) => (it.region ? it.label : (cityIn(`${it.org} ${it.title}`) || "SP (estadual)"));
const salario = (v) => (v.match(/R\$\s*[\d.,]+/) || [null])[0];
const isEstadual = (it) => whereOf(it) === "SP (estadual)";
const novosA = listA.filter(isNew).sort((a, b) => isEstadual(a) - isEstadual(b) || (a.area === "TI" ? 0 : 1) - (b.area === "TI" ? 0 : 1));
const novosB = listB.filter(isNew);
await pool([...novosA, ...novosB], 4, async (it) => {
  const t = it.text ?? await articleText(it.url);
  it.prova = examDate(t);
  it.localProva = examPlace(t);
});

const common = (it) => {
  const sal = salario(it.vagas);
  return `${it.cargos || "ver edital"}${it.varios ? " (cargos a verificar)" : ""} | ${it.vagas.replace(/\s*até R\$.*/, "") || "vagas: ver edital"} | salário: ${sal ? "até " + sal : "ver edital"} | ${it.nivel || "nível: ver edital"} | inscrições até: ${it.ce || "a definir"}`;
};
const fonte = (it) => `fonte: ${it.fonte}${it.tambem ? " + " + it.tambem : ""}`;
const linesA = novosA.map((it) => `- [ ] ${it.url} | ${TAG_A} ${it.area} · ${it.org} — ${isEstadual(it) ? "SP (estadual)" : `${whereOf(it)}/SP`} | ${common(it)} | ${fonte(it)} | prova: ${it.prova || "ver edital"}`);
const linesB = novosB.map((it) => `- [ ] ${it.url} | ${TAG_B} ${it.org} — ${it.uf} | ${common(it)} | local da prova: ${it.localProva || "ver edital"} | teletrabalho: "${it.remote}" | ${fonte(it)} | prova: ${it.prova || "ver edital"}`);

// Migra tags antigas do INBOX ([Concurso - Superior]/[Concurso - TI], região) para a Frente A; idempotente.
let migrated = 0;
const cur = existing.split("\n").map((l) => {
  const m = l.match(/^(- \[[ x]\] https?:\/\/\S+ \| )\[Concurso - (Superior|TI)\] /);
  if (!m) return l;
  migrated++;
  return l.replace(`[Concurso - ${m[2]}] `, `${TAG_A} ${m[2]} · `);
});
// Preenche a prova nas linhas pendentes que ainda dizem "prova: ver edital".
let refreshed = 0;
for (let i = 0; i < cur.length; i++) {
  if (!/^- \[ \] https?:\/\/\S+ \| \[Concurso - /.test(cur[i]) || !/prova: ver edital$/.test(cur[i])) continue;
  const d = examDate(await articleText(cur[i].split(" ")[3]));
  if (d) { cur[i] = cur[i].replace(/prova: ver edital$/, "prova: " + d); refreshed++; }
}
const base = cur.join("\n");

log(`\nFrente A ${TAG_A}: ${listA.length} abertos, ${novosA.length} novos`);
linesA.forEach((l) => log(l));
log(`\nFrente B ${TAG_B}: ${listB.length} abertos com teletrabalho/híbrido citado, ${novosB.length} novos`);
linesB.forEach((l) => log(l));
const sem = globalThis.__semMencao || [];
if (sem.length) log(`\n(${sem.length} editais de TI fora da região sem menção a teletrabalho na notícia ficaram de fora; confira o edital se quiser: ${sem.slice(0, 8).map((x) => x.org.split(" - ")[0]).join(", ")}${sem.length > 8 ? "…" : ""})`);
log(`\nTags antigas migradas: ${migrated}; datas de prova preenchidas em itens existentes: ${refreshed}.`);

const lines = [...linesA, ...linesB];
if (DRY || (!lines.length && !refreshed && !migrated)) { if (DRY) log("(dry-run: nada gravado)"); process.exit(0); }

// Insere no fim da seção "## Pending".
const m = base.match(/^## Pending\s*$/m);
let out;
if (!m) out = base.trimEnd() + "\n\n## Pending\n\n" + lines.join("\n") + "\n";
else {
  const start = m.index + m[0].length;
  const next = base.slice(start).search(/^## /m);
  const end = next < 0 ? base.length : start + next;
  out = base.slice(0, end).trimEnd() + (lines.length ? "\n" + lines.join("\n") : "") + "\n" + (next < 0 ? "" : "\n" + base.slice(end));
}
writeFileSync(PIPELINE, out);
log(`Gravado em data/pipeline.md (${linesA.length} Frente A, ${linesB.length} Frente B, ${refreshed} datas atualizadas, ${migrated} tags migradas).`);
