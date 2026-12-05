import { useState } from "react";

type Lang = "pt-BR" | "en";
type Scope = "all" | "money" | "food" | "house";
type Entry = {
  scope: Scope[];
  icon: string;
  title: string;
  detail: string;
  amount?: string;
  kind?: "in" | "out";
  origin: string;
  person: string;
};

const copy = {
  "pt-BR": {
    nav: ["Como funciona", "Windows", "Android", "Perguntas"],
    eyebrow: "A casa em movimento, com contexto",
    title: "As contas da casa com contexto.",
    intro:
      "Compras, tarefas e despesas no mesmo histórico. Veja o que aconteceu, quando aconteceu e quem registrou — no PC e no Android.",
    windows: "Baixar para Windows",
    windowsFormat: "ZIP x64",
    android: "Baixar para Android",
    androidFormat: "APK universal",
    local:
      "Dados locais no PC · Android requer o Homie ativo no PC e rede privada",
    demo: "PRÉVIA ILUSTRATIVA DA ATIVIDADE",
    activity: "Atividade",
    today: "SEXTA-FEIRA, 4 DE DEZEMBRO",
    sample: "Simula\u00e7\u00e3o - dados fict\u00edcios",
    origin: "Origem",
    date: "Data",
    person: "Pessoa",
    value: "Valor",
    scopes: {
      all: "Tudo",
      money: "Dinheiro",
      food: "Alimentos",
      house: "Casa",
    },
    rows: [
      {
        scope: ["food", "money"],
        icon: "↗",
        title: "Compra registrada",
        detail: "Leite · 2 un. · Mercado Pão de Açúcar",
        amount: "R$ 12,98",
        origin: "Compras / despensa",
        person: "Marina",
      },
      {
        scope: ["money"],
        icon: "↓",
        title: "Conta paga",
        detail: "Internet · por Marina",
        amount: "− R$ 119,90",
        kind: "out",
        origin: "Dinheiro / contas",
        person: "Marina",
      },
      {
        scope: ["house"],
        icon: "✓",
        title: "Tarefa concluída",
        detail: "Trocar filtro do purificador · por Caio",
        origin: "Casa / tarefas",
        person: "Caio",
      },
      {
        scope: ["money"],
        icon: "↑",
        title: "Valor recebido",
        detail: "Divisão da conta de luz · por Marina",
        amount: "+ R$ 85,00",
        kind: "in",
        origin: "Dinheiro / recebimentos",
        person: "Marina",
      },
    ] as Entry[],
    context:
      "Esta simula\u00e7\u00e3o mostra compras, contas e tarefas em um hist\u00f3rico compartilhado.",
    chain: "Cada registro conta uma parte da rotina.",
    chainText:
      "Na Atividade, filtre compras, dinheiro ou tarefas. Abra um registro para conferir origem, data, pessoa e valor quando houver.",
    benefit1: "Compras que atualizam o estoque",
    benefit1t:
      "Registre uma compra total ou parcial e acompanhe os itens que entraram na despensa.",
    benefit2: "Despesas com o histórico junto",
    benefit2t:
      "Veja contas pagas e valores recebidos na sequência dos demais acontecimentos da casa.",
    benefit3: "Rotina atribuída a alguém",
    benefit3t:
      "Consulte tarefas e movimentos com data e pessoa responsável, no histórico compartilhado.",
    get: "Comece no computador. Continue no celular.",
    getText:
      "O Windows mantém os dados na sua máquina. O Android se conecta ao Homie que está rodando na sua rede privada.",
    winTitle: "Windows portátil",
    step1: "Baixe e extraia o ZIP completo",
    step2: "Abra Homie.exe na pasta extraída",
    step3:
      "O navegador padrão abre o Homie. Deixe o PC ligado para usar no Android.",
    downloadZip: "Baixar para Windows",
    androidTitle: "Android pareado",
    astep1: "Instale o APK universal no Android",
    astep2:
      "No Homie do PC, ative Acesso pelo celular e escolha a rede privada",
    astep3:
      "No Android, encontre o PC e escaneie o QR temporário. O host precisa continuar rodando.",
    downloadApk: "Baixar para Android",
    private:
      "Os dados ficam no computador. O telefone acessa o host pela rede privada selecionada.",
    faqTitle: "Antes de começar",
    q1: "Preciso criar uma conta?",
    a1: "Não. O Homie guarda os dados no computador e não exige conta na nuvem.",
    q2: "O Android funciona com o computador desligado?",
    a2: "Não. O aplicativo Android lê e grava dados no host Windows, que precisa estar ligado e acessível pela rede privada.",
    q3: "Como faço o pareamento?",
    a3: "Ative o acesso móvel no PC, escolha um endereço privado e escaneie no Android o QR de uso único exibido pelo Homie.",
    q4: "Onde encontro versões e código-fonte?",
    a4: "Use a página de releases do GitHub para as versões atuais; o código também está no GitHub e no SourceForge.",
    release: "Todas as versões",
    source: "Código-fonte",
    sourceforge: "SourceForge",
    language: "Idioma",
    foot: "Organização da casa, no seu computador.",
  },
  en: {
    nav: ["How it works", "Windows", "Android", "FAQ"],
    eyebrow: "The household, with context",
    title: "Household expenses with context.",
    intro:
      "Shopping, chores, and expenses in one history. See what happened, when, and who recorded it — on your PC and Android.",
    windows: "Download for Windows",
    windowsFormat: "ZIP x64",
    android: "Download for Android",
    androidFormat: "Universal APK",
    local:
      "Local data on PC · Android needs Homie running on PC and a private network",
    demo: "ILLUSTRATIVE ACTIVITY PREVIEW",
    activity: "Activity",
    today: "FRIDAY, DECEMBER 4",
    sample: "Simulation - fictional data",
    origin: "Source",
    date: "Date",
    person: "Person",
    value: "Amount",
    scopes: { all: "All", money: "Money", food: "Food", house: "House" },
    rows: [
      {
        scope: ["food", "money"],
        icon: "↗",
        title: "Purchase recorded",
        detail: "Milk · 2 units · Pão de Açúcar market",
        amount: "R$ 12.98",
        origin: "Shopping / pantry",
        person: "Marina",
      },
      {
        scope: ["money"],
        icon: "↓",
        title: "Bill paid",
        detail: "Internet · by Marina",
        amount: "− R$ 119.90",
        kind: "out",
        origin: "Money / bills",
        person: "Marina",
      },
      {
        scope: ["house"],
        icon: "✓",
        title: "Task completed",
        detail: "Replace water filter · by Caio",
        origin: "House / chores",
        person: "Caio",
      },
      {
        scope: ["money"],
        icon: "↑",
        title: "Money received",
        detail: "Share of the electricity bill · by Marina",
        amount: "+ R$ 85.00",
        kind: "in",
        origin: "Money / incoming payments",
        person: "Marina",
      },
    ] as Entry[],
    context:
      "This simulation shows purchases, bills, and chores in a shared activity history.",
    chain: "Every entry tells part of the story.",
    chainText:
      "In Activity, filter purchases, money, or chores. Open an entry to check its source, date, person, and amount when available.",
    benefit1: "Purchases that update pantry stock",
    benefit1t:
      "Record a full or partial purchase and track the items added to your pantry.",
    benefit2: "Expenses with their history",
    benefit2t:
      "See bills paid and money received alongside the rest of your household activity.",
    benefit3: "Household routines with ownership",
    benefit3t:
      "Review tasks and stock movements with dates and the person responsible.",
    get: "Start on your PC. Continue on your phone.",
    getText:
      "Windows keeps data on your computer. Android connects to Homie running on your private network.",
    winTitle: "Portable Windows app",
    step1: "Download and extract the complete ZIP",
    step2: "Open Homie.exe from the extracted folder",
    step3:
      "Your default browser opens Homie. Keep the PC running to use Android.",
    downloadZip: "Download for Windows",
    androidTitle: "Paired Android",
    astep1: "Install the universal APK on Android",
    astep2:
      "In Homie on PC, enable Mobile Access and choose the private network",
    astep3:
      "On Android, find your PC and scan its temporary QR. The host must keep running.",
    downloadApk: "Download for Android",
    private:
      "Data stays on your computer. Your phone connects to the host over the selected private network.",
    faqTitle: "Before you start",
    q1: "Do I need an account?",
    a1: "No. Homie keeps data on your computer and does not require a cloud account.",
    q2: "Does Android work while my PC is off?",
    a2: "No. The Android app reads and writes data on the Windows host, which must be running and reachable over the private network.",
    q3: "How do I pair my phone?",
    a3: "Enable mobile access on your PC, choose a private address, and scan the one-time QR shown by Homie on Android.",
    q4: "Where can I get releases and source code?",
    a4: "Use GitHub Releases for current versions. Source code is available on GitHub and SourceForge.",
    release: "All releases",
    source: "Source code",
    sourceforge: "SourceForge",
    language: "Language",
    foot: "Household organization, on your computer.",
  },
} satisfies Record<Lang, unknown>;

const releases = "https://github.com/leobrqz/Homie/releases/latest";
const zip = `${releases}/download/Homie-Windows-x64.zip`;
const apk = `${releases}/download/homie-universal.apk`;

export default function Painel({
  lang,
  onLanguageChange,
}: {
  lang: "pt-BR" | "en";
  onLanguageChange: (lang: "pt-BR" | "en") => void;
}) {
  const t = copy[lang] as (typeof copy)[Lang];
  const [scope, setScope] = useState<Scope>("all");
  const rows =
    scope === "all"
      ? t.rows
      : t.rows.filter((row) => row.scope.includes(scope));
  return (
    <div className="painel">
      <header className="painel-top">
        <a
          className="painel-brand"
          href="#inicio"
          aria-label={lang === "pt-BR" ? "Homie, início" : "Homie, home"}
        >
          <span className="painel-mark">h.</span>
          <span>homie</span>
        </a>
        <nav
          aria-label={
            lang === "pt-BR" ? "Navegação principal" : "Main navigation"
          }
        >
          <a href="#como-funciona">{t.nav[0]}</a>
          <a href="#windows">{t.nav[1]}</a>
          <a href="#android">{t.nav[2]}</a>
          <a href="#perguntas">{t.nav[3]}</a>
        </nav>
        <label className="painel-language">
          <span className="painel-sr">{t.language}</span>
          <select
            value={lang}
            onChange={(event) => onLanguageChange(event.target.value as Lang)}
            aria-label={t.language}
          >
            <option value="pt-BR">PT</option>
            <option value="en">EN</option>
          </select>
        </label>
      </header>
      <main id="main">
        <section className="painel-hero" id="inicio">
          <div className="painel-hero-copy">
            <h1>{t.title}</h1>
            <p className="painel-lede">{t.intro}</p>
            <div className="painel-actions">
              <a className="painel-primary" href={zip}>
                {t.windows}
                <span aria-hidden="true">↗</span>
              </a>
              <a className="painel-secondary" href={apk}>
                {t.android}
                <span aria-hidden="true">↗</span>
              </a>
            </div>
            <p className="painel-local">
              <span>◉</span>
              {t.local}
            </p>
          </div>
          <div className="painel-stage">
            <div className="painel-stage-caption">
              <span>{t.demo}</span>
              <span className="painel-live">
                <i /> HOMIE
              </span>
            </div>
            <div className="painel-app">
              <aside className="painel-sidebar">
                <div className="painel-app-brand">
                  <b>h.</b> Homie
                </div>
                <div className="painel-house">
                  ⌂{" "}
                  <span>
                    {lang === "pt-BR" ? "Casa da Marina" : "Marina's home"}
                  </span>
                </div>
                <div className="painel-side-label">
                  {lang === "pt-BR" ? "CASA" : "HOUSE"}
                </div>
                <div className="painel-side-item">
                  ◫ <span>{lang === "pt-BR" ? "Visão geral" : "Overview"}</span>
                </div>
                <div className="painel-side-item">
                  ▧{" "}
                  <span>
                    {lang === "pt-BR"
                      ? "Estoque e compras"
                      : "Pantry & shopping"}
                  </span>
                </div>
                <div className="painel-side-item">
                  ✓ <span>{lang === "pt-BR" ? "Tarefas" : "Tasks"}</span>
                </div>
                <div className="painel-side-item is-current">
                  ◷ <span>{t.activity}</span>
                </div>
                <div className="painel-sidebar-bottom">
                  ⚙{" "}
                  <span>{lang === "pt-BR" ? "Configurações" : "Settings"}</span>
                </div>
              </aside>
              <section className="painel-feed">
                <div className="painel-feed-title">
                  <div>
                    <small>
                      {lang === "pt-BR"
                        ? "HISTÓRICO DA CASA"
                        : "HOUSEHOLD HISTORY"}
                    </small>
                    <h2>{t.activity}</h2>
                  </div>
                  <span className="painel-sample">{t.sample}</span>
                </div>
                <div
                  className="painel-filter"
                  role="group"
                  aria-label={
                    lang === "pt-BR" ? "Filtrar atividade" : "Filter activity"
                  }
                >
                  {(["all", "money", "food", "house"] as Scope[]).map(
                    (item) => (
                      <button
                        key={item}
                        type="button"
                        aria-pressed={scope === item}
                        onClick={() => setScope(item)}
                      >
                        {t.scopes[item]}
                      </button>
                    ),
                  )}
                </div>
                <div className="painel-date">{t.today}</div>
                <div className="painel-rows" aria-live="polite">
                  {rows.map((row) => (
                    <details className="painel-row" key={row.title}>
                      <summary>
                        <span className={`painel-row-icon icon-${row.scope[0]}`}>
                          {row.icon}
                        </span>
                        <span className="painel-row-copy">
                          <b>{row.title}</b>
                          <small>{row.detail}</small>
                        </span>
                        {row.amount && (
                          <strong className={row.kind === "in" ? "amount-in" : ""}>
                            {row.amount}
                          </strong>
                        )}
                      </summary>
                      <div className="painel-row-details">
                        <span><b>{t.origin}</b>{row.origin}</span>
                        <span><b>{t.date}</b>{t.today}</span>
                        <span><b>{t.person}</b>{row.person}</span>
                        {row.amount && <span><b>{t.value}</b>{row.amount}</span>}
                      </div>
                    </details>
                  ))}
                </div>
                <p className="painel-context">
                  {scope === "all"
                    ? t.context
                    : t.rows.find((row) => row.scope.includes(scope))?.detail}
                </p>
              </section>
            </div>
          </div>
        </section>
        <section className="painel-story" id="como-funciona">
          <div className="painel-story-intro">
            <p className="painel-eyebrow">
              <i />
              {lang === "pt-BR" ? "UM HISTÓRICO ÚTIL" : "A USEFUL HISTORY"}
            </p>
            <h2>{t.chain}</h2>
            <p>{t.chainText}</p>
          </div>
          <div className="painel-benefits">
            <article>
              <span>•</span>
              <h3>{t.benefit1}</h3>
              <p>{t.benefit1t}</p>
            </article>
            <article>
              <span>•</span>
              <h3>{t.benefit2}</h3>
              <p>{t.benefit2t}</p>
            </article>
            <article>
              <span>•</span>
              <h3>{t.benefit3}</h3>
              <p>{t.benefit3t}</p>
            </article>
          </div>
        </section>
        <section className="painel-setup">
          <div className="painel-setup-head">
            <p className="painel-eyebrow">
              <i />
              {lang === "pt-BR" ? "INSTALAÇÃO E ACESSO" : "INSTALL AND CONNECT"}
            </p>
            <h2>{t.get}</h2>
            <p>{t.getText}</p>
          </div>
          <div className="painel-platforms">
            <article id="windows">
              <div className="painel-platform-top">
                <span className="painel-platform-icon">⊞</span>
                <span>WINDOWS</span>
              </div>
              <h3>{t.winTitle}</h3>
              <ol>
                <li>{t.step1}</li>
                <li>{t.step2}</li>
                <li>{t.step3}</li>
              </ol>
              <a href={zip}>
                <span className="painel-download-copy">{t.windows}<small>{t.windowsFormat}</small></span>
                <span aria-hidden="true">{"\u2197"}</span>
              </a>
            </article>
            <article id="android">
              <div className="painel-platform-top">
                <span className="painel-platform-icon">▣</span>
                <span>ANDROID</span>
              </div>
              <h3>{t.androidTitle}</h3>
              <ol>
                <li>{t.astep1}</li>
                <li>{t.astep2}</li>
                <li>{t.astep3}</li>
              </ol>
              <a href={apk}>
                <span className="painel-download-copy">{t.android}<small>{t.androidFormat}</small></span>
                <span aria-hidden="true">{"\u2197"}</span>
              </a>
            </article>
          </div>
          <p className="painel-privacy">
            <span>⌁</span>
            {t.private}
          </p>
        </section>
        <section className="painel-faq" id="perguntas">
          <div>
            <p className="painel-eyebrow">
              <i />
              FAQ
            </p>
            <h2>{t.faqTitle}</h2>
          </div>
          <div className="painel-questions">
            <details>
              <summary>{t.q1}</summary>
              <p>{t.a1}</p>
            </details>
            <details>
              <summary>{t.q2}</summary>
              <p>{t.a2}</p>
            </details>
            <details>
              <summary>{t.q3}</summary>
              <p>{t.a3}</p>
            </details>
            <details>
              <summary>{t.q4}</summary>
              <p>{t.a4}</p>
            </details>
          </div>
        </section>
      </main>
      <footer className="painel-footer">
        <a className="painel-brand" href="#inicio">
          <span className="painel-mark">h.</span>
          <span>homie</span>
        </a>
        <p>{t.foot}</p>
        <div>
          <a href={releases}>{t.release}</a>
          <a href="https://github.com/leobrqz/Homie">{t.source}</a>
          <a href="https://sourceforge.net/projects/homie/">{t.sourceforge}</a>
        </div>
      </footer>
    </div>
  );
}
