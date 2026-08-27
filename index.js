/**
 * Bot WhatsApp - Disparo de Foto
 * Envia fotos do PC quando alguém digita #codigo-numero (ex: #123 envia 123-1.ext, #123-2 envia 123-2.ext).
 * Utiliza o seu número via conexão WhatsApp Web (QR Code).
 */

require('dotenv').config();

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');

// A lista de chats permitidos vem do arquivo .env (variável CHATS_PERMITIDOS),
// para não deixar números e IDs de grupo expostos no código-fonte.
// Se o .env não existir, o bot não inicia (evita responder em todos os chats por acidente).
if (process.env.CHATS_PERMITIDOS === undefined) {
    console.error('ERRO: variável CHATS_PERMITIDOS não encontrada.');
    console.error('Crie o arquivo .env na pasta do bot (use o .env.example como modelo) e tente novamente.');
    process.exit(1);
}

// Configurações principais (definidas no arquivo .env)
const CONFIG = {
    pastaFotos: process.env.PASTA_FOTOS || path.join('C:', 'Fotos Bot Catalogo'),
    // Grupos terminam com @g.us e conversas privadas com @c.us (ou @lid, resolvido em tempo de execução).
    // Vazio = todos os chats.
    chatsPermitidos: process.env.CHATS_PERMITIDOS.split(',').map((id) => id.trim()).filter(Boolean),
    // Ative com DEBUG=1 para logs extras de diagnóstico
    debug: process.env.DEBUG === '1'
};

// Cache lid -> telefone (@c.us), para não resolver o mesmo contato várias vezes
const cacheLidParaTelefone = new Map();

/**
 * Resolve o ID real do chat para comparação com CHATS_PERMITIDOS.
 * O WhatsApp passou a usar @lid em conversas privadas; o .env continua com @c.us.
 * Esta função traduz @lid -> @c.us quando possível.
 */
async function resolverIdsDoChat(chatId) {
    const ids = new Set([chatId]);
    if (!chatId.endsWith('@lid')) return ids;

    if (cacheLidParaTelefone.has(chatId)) {
        const telefone = cacheLidParaTelefone.get(chatId);
        if (telefone) ids.add(telefone);
        return ids;
    }

    try {
        if (typeof client.getContactLidAndPhone === 'function') {
            const resultado = await client.getContactLidAndPhone([chatId]);
            const telefone = resultado && resultado[0] && resultado[0].pn;
            cacheLidParaTelefone.set(chatId, telefone || null);
            if (telefone) {
                ids.add(telefone);
                log(`  -> Contato @lid resolvido para ${telefone}`);
            }
        }
    } catch (err) {
        if (CONFIG.debug) logErro('Não foi possível resolver @lid para telefone:', err.message || err);
        cacheLidParaTelefone.set(chatId, null);
    }
    return ids;
}

async function chatEstaPermitido(chatId) {
    if (CONFIG.chatsPermitidos.length === 0) return true;
    if (CONFIG.chatsPermitidos.includes(chatId)) return true;

    const ids = await resolverIdsDoChat(chatId);
    for (const id of ids) {
        if (CONFIG.chatsPermitidos.includes(id)) return true;
    }

    // Fallback: compara só os dígitos do telefone (cobre variação com/sem o 9º dígito)
    const digitosPermitidos = CONFIG.chatsPermitidos
        .filter((id) => id.endsWith('@c.us'))
        .map((id) => id.replace(/\D/g, ''));
    for (const id of ids) {
        if (!id.endsWith('@c.us')) continue;
        const digitos = id.replace(/\D/g, '');
        if (digitosPermitidos.some((p) => p === digitos || p.endsWith(digitos) || digitos.endsWith(p))) {
            return true;
        }
    }
    return false;
}

// Extensões de imagem aceitas
const EXTENSOES_IMAGEM = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];

// ==== Logs ====
// Tudo que aparece no terminal também é gravado em bot.log, para consulta posterior
// (o terminal se perde ao fechar a janela; o arquivo fica).
const ARQUIVO_LOG = path.join(__dirname, 'bot.log');

function gravarLogEmArquivo(linha) {
    fs.appendFile(ARQUIVO_LOG, linha + '\r\n', () => {
        // Falha ao gravar log em arquivo não deve derrubar nem poluir o bot
    });
}

// Log sempre visível no terminal, com horário, para acompanhar o que o bot está fazendo
function log(...args) {
    const agora = new Date();
    const dataHora = `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR')}`;
    console.log(`[${agora.toLocaleTimeString('pt-BR')}]`, ...args);
    gravarLogEmArquivo(`[${dataHora}] ${args.join(' ')}`);
}

// Erros: aparecem no terminal como erro e também vão para o arquivo
function logErro(...args) {
    const agora = new Date();
    const dataHora = `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR')}`;
    console.error(`[${agora.toLocaleTimeString('pt-BR')}]`, ...args);
    gravarLogEmArquivo(`[${dataHora}] ERRO: ${args.join(' ')}`);
}

// Resume o texto da mensagem para o log (evita despejar mensagens longas no terminal)
function resumirTexto(texto, max = 60) {
    const t = String(texto || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max) + '…' : t;
}

// ==== Textos variados ====
// Sorteia uma frase entre as opções, para o bot não repetir sempre a mesma resposta
// (uma pessoa real também não responde com a frase idêntica todas as vezes).
function escolher(opcoes) {
    return opcoes[Math.floor(Math.random() * opcoes.length)];
}

const MSGS_FOTO_NAO_ENCONTRADA = [
    'Infelizmente não temos essa foto, mas vamos providenciar 🙏',
    'Não encontrei essa foto aqui 😕 já vou providenciar!',
    'Essa aqui ainda não tenho no catálogo, mas já anotei pra providenciar 👍',
    'Hmm, não achei essa foto 🤔 Vou verificar e já te retorno.',
    'Ainda não fizemos a foto desse produto 📷 mas vamos providenciar.',
    'Essa não encontrei por aqui 😬 mas já vou dar uma olhada pra você.',
    'Putz, essa ainda não está no nosso catálogo 😅 já vamos providenciar!',
    'Não achei nada com esse código 🔍 Vou verificar e te aviso.',
    'Essa foto ainda não chegou aqui 😕 já anotei pra fazer.',
    'Não tenho essa no momento 🙏 assim que sair eu te mando.',
    'Código conferido, mas a foto ainda não está disponível 📷',
    'Ainda não temos essa imagem pronta. Já ficou na lista pra providenciar ✅',
    'Essa eu não localizei agora 🤔 já vou atrás pra você.',
    'Opa, essa ainda falta no catálogo 😅 já anotei aqui.',
    'Não encontrei esse código nas fotos 🔍 vamos providenciar.',
    'Essa ainda não foi fotografada 📷 já pedi pra incluir.',
    'Não tem essa foto aqui agora, mas já está na fila pra fazer 👍',
    'Infelizmente essa ainda não está pronta. Já registrei o pedido 🙏',
    'Esse item ainda não tem foto no catálogo. Já anotei 📝',
    'Não achei essa imagem 😕 mas não se preocupa, vamos providenciar.',
    'Essa ainda não está no acervo 📷 já deixei anotado.',
    'Não localizei essa foto agora. Já encaminhei pra produção 👍',
    'Ainda não temos essa. Assim que ficar pronta eu te envio 🙏',
    'Esse código não tem foto aqui ainda 😕 já está na lista.',
    'Não encontrei no catálogo, mas já pedi pra fotografar ✅',
    'Foto ainda indisponível. Já anotei o código pra providenciar 📝',
    'Essa eu não tenho em mãos agora 🤔 já vou providenciar.',
    'Ainda não saiu a foto desse item. Já ficou registrado 📷',
    'Não achei esse arquivo aqui 🔍 já anotei pra você.',
    'Essa peça ainda não tem imagem. Vamos fazer e te mando 👍',
    'Poxa, essa ainda falta 😅 já está na fila de fotos.',
    'Não temos essa no momento, mas já solicitei 🙏',
    'Código ok, foto ainda não. Já pedi pra incluir no catálogo ✅',
    'Essa ainda não foi feita. Já anotei aqui 📝',
    'Não encontrei a imagem desse código 😕 já vou atrás.',
    'Ainda não está disponível 📷 assim que tiver eu te mando.',
    'Essa eu não vi no catálogo agora. Já registrei o pedido 👍',
    'Foto não encontrada. Já deixei anotado pra providenciar 🔍',
    'Ainda não temos essa versão fotografada 🙏',
    'Não achei essa. Já está na lista de pendências 📝',
    'Essa ainda não entrou no catálogo 😅 já pedi pra incluir.',
    'Não tenho essa foto pronta agora. Já anotei 📷',
    'Infelizmente essa ainda falta. Já encaminhei 🙏',
    'Não localizei no acervo 🤔 já vou providenciar pra você.',
    'Esse código ainda está sem foto. Já ficou na fila ✅',
    'Ainda não tem imagem desse produto. Já anotei aqui 👍',
    'Não encontrei agora, mas já está anotado pra fazer 📝',
    'Essa ainda não está disponível no catálogo 📷',
    'Não tenho essa aqui 😕 já pedi pra fotografar.',
    'Foto pendente ainda. Já registrei o código 🔍',
    'Ainda não conseguimos essa. Já está na lista 🙏',
    'Não achei nada com esse código no momento 😅 já vou providenciar.',
    'Essa imagem ainda não existe aqui. Já anotei ✅',
    'Não encontrei, mas não se preocupa: já pedi pra fazer 👍'
];

const LEGENDAS_FOTO = [
    (codigo, numero) => `Foto #${codigo}-${numero}`,
    (codigo, numero) => `Aqui está a foto: #${codigo}-${numero} 📸`,
    (codigo, numero) => `#${codigo}-${numero}`,
    (codigo, numero) => `Segue a foto do código #${codigo}-${numero} 👍`,
    (codigo, numero) => `Encontrei! #${codigo}-${numero} 😊`,
    (codigo, numero) => `Essa é a foto do código #${codigo}-${numero} 📷`,
    (codigo, numero) => `Aqui está #${codigo}-${numero}`,
    (codigo, numero) => `Pronto, essa é a foto do código #${codigo}-${numero} ✅`,
    (codigo, numero) => `Foto encontrada: #${codigo}-${numero}`,
    (codigo, numero) => `É essa aqui: #${codigo}-${numero} 📸`,
    (codigo, numero) => `Olha ela aqui: #${codigo}-${numero} 😊`,
    (codigo, numero) => `Foto do código #${codigo}-${numero}`,
    (codigo, numero) => `Achei! Segue #${codigo}-${numero} 📷`,
    (codigo, numero) => `Essa é ela: #${codigo}-${numero}`,
    (codigo, numero) => `Mandando a foto #${codigo}-${numero} 👍`,
    (codigo, numero) => `Aqui, #${codigo}-${numero} 📸`,
    (codigo, numero) => `Foto pronta: #${codigo}-${numero} ✅`,
    (codigo, numero) => `Consegui! #${codigo}-${numero}`,
    (codigo, numero) => `Segue aí a foto #${codigo}-${numero} 😊`,
    (codigo, numero) => `Do catálogo: #${codigo}-${numero}`,
    (codigo, numero) => `Olha só: #${codigo}-${numero} 📷`,
    (codigo, numero) => `Foto que você pediu: #${codigo}-${numero}`,
    (codigo, numero) => `Aí está #${codigo}-${numero} 👍`,
    (codigo, numero) => `Localizei: #${codigo}-${numero} 📸`,
    (codigo, numero) => `Segue o código #${codigo}-${numero}`,
    (codigo, numero) => `Essa aqui é a #${codigo}-${numero} ✅`,
    (codigo, numero) => `Tá na mão: #${codigo}-${numero}`,
    (codigo, numero) => `Foto do item #${codigo}-${numero} 📷`,
    (codigo, numero) => `Enviei a #${codigo}-${numero} 😊`,
    (codigo, numero) => `Aqui vai: #${codigo}-${numero}`,
    (codigo, numero) => `Imagem do código #${codigo}-${numero} 📸`,
    (codigo, numero) => `Pronto! #${codigo}-${numero}`,
    (codigo, numero) => `Achei no catálogo: #${codigo}-${numero} 👍`,
    (codigo, numero) => `Essa é a #${codigo}-${numero}`,
    (codigo, numero) => `Mandando #${codigo}-${numero} 📷`,
    (codigo, numero) => `Foto conferida: #${codigo}-${numero} ✅`,
    (codigo, numero) => `Olha essa: #${codigo}-${numero}`,
    (codigo, numero) => `Segue a imagem #${codigo}-${numero} 😊`,
    (codigo, numero) => `Encontrei no acervo: #${codigo}-${numero}`,
    (codigo, numero) => `Aí vai a foto #${codigo}-${numero} 📸`,
    (codigo, numero) => `Código #${codigo}-${numero}, segue a foto`,
    (codigo, numero) => `Essa é a foto: #${codigo}-${numero} 👍`,
    (codigo, numero) => `Trazendo a #${codigo}-${numero}`,
    (codigo, numero) => `Foto disponível: #${codigo}-${numero} 📷`,
    (codigo, numero) => `Aqui tem: #${codigo}-${numero}`,
    (codigo, numero) => `Envio referente a #${codigo}-${numero} ✅`,
    (codigo, numero) => `Dá uma olhada: #${codigo}-${numero} 😊`,
    (codigo, numero) => `Foto do pedido #${codigo}-${numero}`,
    (codigo, numero) => `Segue abaixo #${codigo}-${numero} 📸`,
    (codigo, numero) => `Encontrei essa: #${codigo}-${numero}`,
    (codigo, numero) => `A foto #${codigo}-${numero} está aqui 👍`,
    (codigo, numero) => `Catálogo #${codigo}-${numero}`,
    (codigo, numero) => `Prontinho: #${codigo}-${numero} 📷`,
    (codigo, numero) => `Essa corresponde a #${codigo}-${numero}`
];

// Controle de uso: 1 foto por usuário, com intervalo variável entre envios
// (ex.: 1 min numa foto, 2 min na seguinte) para o ritmo não parecer mecânico.
const INTERVALO_ENTRE_FOTOS_MS_MIN = 60 * 1000;   // 1 min
const INTERVALO_ENTRE_FOTOS_MS_MAX = 120 * 1000;  // 2 min
const proximoEnvioLivreEm = new Map(); // idUsuario -> timestamp em que o próximo envio pode sair

function verificarLimiteUso(idUsuario) {
    const livreEm = proximoEnvioLivreEm.get(idUsuario) || 0;
    return Date.now() >= livreEm;
}

function registrarUso(idUsuario) {
    const intervalo = aleatorioEntre(INTERVALO_ENTRE_FOTOS_MS_MIN, INTERVALO_ENTRE_FOTOS_MS_MAX);
    proximoEnvioLivreEm.set(idUsuario, Date.now() + intervalo);
    log(`  -> Próximo envio de ${idUsuario} liberado em ${formatarDuracao(intervalo)}.`);
    registrarFotoNoBloco();
}

function formatarDuracao(ms) {
    const totalSeg = Math.max(0, Math.round(ms / 1000));
    const horas = Math.floor(totalSeg / 3600);
    const min = Math.floor((totalSeg % 3600) / 60);
    const seg = totalSeg % 60;
    const partes = [];
    if (horas > 0) partes.push(`${horas}h`);
    if (min > 0) partes.push(`${min}min`);
    if (seg > 0 && horas === 0) partes.push(`${seg}s`);
    return partes.join(' ') || '0s';
}

// Disparo em massa (encarte): a cada N fotos a conta pausa algumas horas
// e depois retoma a fila sozinha. Evita 80+ mídias seguidas no mesmo grupo.
const FOTOS_POR_BLOCO = 40;
const PAUSA_ENTRE_BLOCOS_MS_MIN = 2 * 60 * 60 * 1000; // 2h
const PAUSA_ENTRE_BLOCOS_MS_MAX = 3 * 60 * 60 * 1000; // 3h
let fotosNoBlocoAtual = 0;
let pausaBlocoAte = 0;

function contaEstaEmPausaDeBloco() {
    return Date.now() < pausaBlocoAte;
}

function registrarFotoNoBloco() {
    fotosNoBlocoAtual += 1;
    log(`  -> Fotos neste bloco: ${fotosNoBlocoAtual}/${FOTOS_POR_BLOCO}.`);
    if (fotosNoBlocoAtual < FOTOS_POR_BLOCO) return;

    const pausa = aleatorioEntre(PAUSA_ENTRE_BLOCOS_MS_MIN, PAUSA_ENTRE_BLOCOS_MS_MAX);
    pausaBlocoAte = Date.now() + pausa;
    fotosNoBlocoAtual = 0;
    log(`Bloco de ${FOTOS_POR_BLOCO} fotos atingido. Pausa de ${formatarDuracao(pausa)} antes de continuar.`);
}

async function aguardarFimPausaDeBloco() {
    if (!contaEstaEmPausaDeBloco()) return;
    const restante = pausaBlocoAte - Date.now();
    log(`Aguardando pausa de bloco (${formatarDuracao(restante)})...`);
    await aguardar(restante);
}

// Remove periodicamente usuários cujo intervalo já venceu, para o Map não crescer para sempre
const LIMPEZA_RATE_LIMIT_INTERVALO_MS = 10 * 60 * 1000; // 10 minutos
setInterval(() => {
    const agora = Date.now();
    for (const [idUsuario, livreEm] of proximoEnvioLivreEm) {
        if (agora >= livreEm) proximoEnvioLivreEm.delete(idUsuario);
    }
}, LIMPEZA_RATE_LIMIT_INTERVALO_MS).unref();

// ==== Pedidos em espera (rate limit) ====
// A pessoa pode pedir quantas fotos quiser: o excedente entra nesta fila e é
// entregue automaticamente, 1 por vez, com intervalo variável (~1 min a 2 min)
// por usuário. Código repetido (já na espera) é ignorado para não mandar a mesma foto duas vezes.
const pedidosEmEspera = new Map(); // idUsuario -> { itens: [{ comando, msg, chatId }] }
const entregandoEspera = new Set(); // evita liberar 2 pedidos do mesmo usuário ao mesmo tempo
const envioImediatoReservado = new Set(); // 1 envio "da vez" por usuário (evita corrida entre mensagens)

function podeEnviarAgora(idUsuario) {
    if (contaEstaEmPausaDeBloco()) return false;
    if (envioImediatoReservado.has(idUsuario)) return false;
    if (entregandoEspera.has(idUsuario)) return false;
    return verificarLimiteUso(idUsuario);
}

/**
 * Guarda um pedido para entrega futura. Retorna:
 * - 'guardado'  → pedido ficou na espera (não responde nada agora)
 * - 'duplicado' → mesmo código já está na espera (ignora em silêncio)
 */
function guardarPedidoEmEspera(idUsuario, comando, msg, chatId) {
    let espera = pedidosEmEspera.get(idUsuario);
    if (!espera) {
        espera = { itens: [] };
        pedidosEmEspera.set(idUsuario, espera);
    }

    const jaExiste = espera.itens.some(
        (item) => item.comando.codigo === comando.codigo && item.comando.numero === comando.numero
    );
    if (jaExiste) return 'duplicado';

    espera.itens.push({ comando, msg, chatId });
    return 'guardado';
}

// Verifica a cada poucos segundos se algum pedido em espera já pode ser entregue
// (o rate limit da pessoa liberou) e o coloca na fila normal de envio.
const VERIFICACAO_ESPERA_INTERVALO_MS = 5 * 1000;
setInterval(() => {
    for (const [idUsuario, espera] of pedidosEmEspera) {
        if (espera.itens.length === 0) {
            pedidosEmEspera.delete(idUsuario);
            continue;
        }
        if (contaEstaEmPausaDeBloco()) continue; // conta pausada após um bloco de fotos
        if (entregandoEspera.has(idUsuario)) continue; // já tem um saindo agora
        if (envioImediatoReservado.has(idUsuario)) continue; // já tem um envio imediato na fila
        if (!verificarLimiteUso(idUsuario)) continue; // ainda no intervalo de espera deste usuário
        const item = espera.itens.shift();
        log(`Limite liberou: entregando pedido em espera #${item.comando.codigo}-${item.comando.numero} de ${idUsuario} (${espera.itens.length} restante(s) na fila).`);
        entregandoEspera.add(idUsuario);
        enfileirarPedido(async () => {
            try {
                await atenderPedido(item.msg, item.chatId, idUsuario, item.comando);
            } finally {
                entregandoEspera.delete(idUsuario);
            }
        });
    }
}, VERIFICACAO_ESPERA_INTERVALO_MS).unref();

const client = new Client({
    authStrategy: new LocalAuth({
        dataPath: path.join(__dirname, '.wwebjs_auth')
    }),
    puppeteer: {
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--disable-extensions',
            '--disable-background-networking',
            '--disable-default-apps',
            '--disable-sync',
            '--disable-translate',
            '--no-first-run',
            '--disable-features=TranslateUI',
            '--disable-software-rasterizer'
        ]
    }
});

// ==== Humanização ====
// Simula alguém abrindo a conversa, lendo e digitando antes de responder, em vez de
// responder instantaneamente (o que soa muito "robótico" para quem está do outro lado).
function aguardar(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function aleatorioEntre(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function marcarComoVisto(chatId) {
    try {
        // client.sendSeen() não precisa montar o modelo completo do chat, então não sofre
        // do bug de "channelMetadata" citado no comentário do handler de mensagens abaixo.
        await client.sendSeen(chatId);
    } catch (err) {
        if (CONFIG.debug) console.warn('Não foi possível marcar como visto:', err.message || err);
    }
}

async function simularDigitando(chatId) {
    try {
        // Evita chat.sendStateTyping() (que exige msg.getChat()/client.getChatById()) pelo mesmo
        // motivo: usa direto o helper interno da lib, que só precisa do ID do chat.
        await client.pupPage.evaluate((id) => {
            window.WWebJS.sendChatstate('typing', id);
        }, chatId);
    } catch (err) {
        if (CONFIG.debug) console.warn('Não foi possível simular digitação:', err.message || err);
    }
}

async function prepararRespostaHumana(chatId) {
    await marcarComoVisto(chatId);
    await aguardar(aleatorioEntre(300, 800));
    await simularDigitando(chatId);
    await aguardar(aleatorioEntre(900, 2200));
}

// ==== Fila de pedidos ====
// Mesmo que várias pessoas peçam fotos ao mesmo tempo, o bot atende um pedido por vez
// (afinal é só um número/uma conta enviando tudo) e aguarda um intervalo extra entre
// um pedido e o próximo. Prioriza segurança do número em vez de velocidade de resposta:
// no mínimo 1 min entre qualquer foto da conta, com variação até 2 min para não ficar um ritmo fixo.
const INTERVALO_ENTRE_PEDIDOS_MS_MIN = 60 * 1000;   // 1 min
const INTERVALO_ENTRE_PEDIDOS_MS_MAX = 120 * 1000;  // 2 min
const filaDePedidos = [];
let filaEmExecucao = false;

function enfileirarPedido(tarefa) {
    filaDePedidos.push(tarefa);
    processarFilaDePedidos();
}

async function processarFilaDePedidos() {
    if (filaEmExecucao) return; // já existe um processamento em andamento
    filaEmExecucao = true;
    try {
        while (filaDePedidos.length > 0) {
            await aguardarFimPausaDeBloco();
            const tarefa = filaDePedidos.shift();
            try {
                await tarefa();
            } catch (err) {
                logErro('Erro ao processar pedido da fila:', err.message || err);
            }
            if (filaDePedidos.length > 0) {
                await aguardar(aleatorioEntre(INTERVALO_ENTRE_PEDIDOS_MS_MIN, INTERVALO_ENTRE_PEDIDOS_MS_MAX));
            }
        }
    } finally {
        filaEmExecucao = false;
    }
}

// ==== Saudação por horário + nome do contato ====
// Na primeira interação de cada usuário no dia, a resposta ganha um cumprimento
// personalizado (ex.: "Bom dia, João!"). Nas interações seguintes do mesmo dia, não repete.
const ultimaSaudacaoPorUsuario = new Map(); // idUsuario -> "AAAA-MM-DD" do último dia já saudado

function dataDeHoje() {
    return new Date().toISOString().slice(0, 10);
}

function saudacaoPorHorario() {
    const hora = new Date().getHours();
    if (hora >= 5 && hora < 12) return 'Bom dia';
    if (hora >= 12 && hora < 18) return 'Boa tarde';
    return 'Boa noite';
}

function ehPrimeiraInteracaoHoje(idUsuario) {
    const hoje = dataDeHoje();
    if (ultimaSaudacaoPorUsuario.get(idUsuario) === hoje) return false;
    ultimaSaudacaoPorUsuario.set(idUsuario, hoje);
    return true;
}

async function obterPrimeiroNome(msg) {
    try {
        const contato = await msg.getContact();
        const nomeCompleto = String(contato.pushname || contato.name || contato.shortName || '').trim();
        if (!nomeCompleto) return null;
        return nomeCompleto.split(' ')[0];
    } catch (err) {
        if (CONFIG.debug) console.warn('Não foi possível obter o nome do contato:', err.message || err);
        return null;
    }
}

/**
 * Monta o prefixo de saudação (ex.: "Bom dia, João! ") só na primeira mensagem
 * do usuário no dia. Retorna string vazia nas demais interações.
 */
async function montarSaudacao(msg, idUsuario) {
    if (!ehPrimeiraInteracaoHoje(idUsuario)) return '';
    const nome = await obterPrimeiroNome(msg);
    const cumprimento = saudacaoPorHorario();
    return nome ? `${cumprimento}, ${nome}! ` : `${cumprimento}! `;
}

function validarConfiguracaoInicial() {
    console.log(`Pasta de fotos configurada: ${CONFIG.pastaFotos}`);
    if (CONFIG.chatsPermitidos.length > 0) {
        console.log(`Chats permitidos (${CONFIG.chatsPermitidos.length}):`);
        for (const id of CONFIG.chatsPermitidos) {
            console.log(`  - ${id}`);
        }
    } else {
        console.log('Chats permitidos: todos (restrição desativada).');
    }
    if (CONFIG.debug) {
        console.log('Modo debug ativado: o Chat ID de cada mensagem será exibido no terminal.');
    }

    if (!fs.existsSync(CONFIG.pastaFotos)) {
        console.warn(`Atenção: pasta de fotos não encontrada em "${CONFIG.pastaFotos}".`);
    }
}

/**
 * Encontra o arquivo de foto pelo código e número.
 * Aceita: nome exato codigo-numero.ext (ex: 123-2.jpg) ou qualquer nome que termine em -codigo-numero.ext
 * (ex: adaptador-mesa-importado-aço-21,1mm-preto-123-2.jpg).
 */
function encontrarFoto(codigo, numero) {
    const codigoTrim = String(codigo).trim();
    const numeroTrim = String(numero).trim();
    const sufixo = `-${codigoTrim}-${numeroTrim}`;

    // 1) Tenta primeiro o nome exato codigo-numero.ext
    for (const ext of EXTENSOES_IMAGEM) {
        const arquivo = path.join(CONFIG.pastaFotos, `${codigoTrim}-${numeroTrim}${ext}`);
        if (fs.existsSync(arquivo) && fs.statSync(arquivo).isFile()) {
            return arquivo;
        }
    }

    // 2) Busca qualquer arquivo cujo nome (sem extensão) termina com -codigo-numero
    try {
        if (!fs.existsSync(CONFIG.pastaFotos)) return null;
        const arquivos = fs.readdirSync(CONFIG.pastaFotos);
        for (const nomeArquivo of arquivos) {
            const ext = path.extname(nomeArquivo).toLowerCase();
            if (!EXTENSOES_IMAGEM.includes(ext)) continue;
            const nomeSemExt = path.basename(nomeArquivo, ext);
            if (nomeSemExt.endsWith(sufixo)) {
                const arquivo = path.join(CONFIG.pastaFotos, nomeArquivo);
                if (fs.statSync(arquivo).isFile()) {
                    return arquivo;
                }
            }
        }
    } catch (err) {
        console.error('Erro ao listar pasta de fotos:', err);
    }
    return null;
}

/**
 * Retorna mensagem amigável para o usuário conforme o tipo de erro ao enviar a foto.
 * Detalhes técnicos continuam no console para diagnóstico.
 */
function mensagemErroEnvio(err) {
    const msg = (err && err.message) ? String(err.message).toLowerCase() : '';
    const code = err && err.code;

    if (code === 'ENOENT' || msg.includes('no such file') || msg.includes('enotfound')) {
        return escolher([
            'A foto não pôde ser lida (arquivo inacessível ou removido).',
            'Não consegui abrir o arquivo dessa foto. Vou verificar aqui.'
        ]);
    }
    if (code === 'EACCES' || msg.includes('permission') || msg.includes('acesso')) {
        return escolher([
            'Sem permissão para ler o arquivo da foto.',
            'Deu um problema de permissão pra acessar essa foto. Já vou verificar.'
        ]);
    }
    if (msg.includes('too large') || msg.includes('tamanho') || msg.includes('size') || msg.includes('payload')) {
        return escolher([
            'A foto é muito grande para enviar. Use uma versão menor (WhatsApp tem limite de tamanho).',
            'Essa foto está grande demais para enviar pelo WhatsApp. Preciso de uma versão menor.'
        ]);
    }
    if (msg.includes('corrupt') || msg.includes('invalid') || msg.includes('formato') || msg.includes('format')) {
        return escolher([
            'A foto pode estar corrompida ou em formato não suportado. Tente outra imagem.',
            'Não consegui enviar essa foto, pode estar com algum problema no arquivo.'
        ]);
    }
    if (msg.includes('timeout') || msg.includes('network') || msg.includes('econnreset')) {
        return escolher([
            'Falha de conexão ao enviar. Tente novamente em instantes.',
            'Deu uma instabilidade na conexão. Pode tentar de novo em um minuto?'
        ]);
    }
    return escolher([
        'Não foi possível enviar a foto. Tente novamente ou use outra foto.',
        'Algo deu errado ao enviar essa foto. Vou verificar e já te retorno.'
    ]);
}

/**
 * Extrai todos os comandos no formato #codigo ou #codigo-numero de uma mensagem
 * (ex: "#123 #456-2" vira dois pedidos). Quando o número não é informado, assume "1".
 * Códigos repetidos na mesma mensagem são ignorados.
 */
function processarComandos(texto) {
    const comandos = [];
    const vistos = new Set();
    for (const match of texto.matchAll(/#\s*(\d+)(?:\s*-\s*(\d+))?/gi)) {
        const comando = { codigo: match[1], numero: match[2] || '1' };
        const chave = `${comando.codigo}-${comando.numero}`;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        comandos.push(comando);
    }
    return comandos;
}

// ==== Registro de fotos faltantes ====
// Toda vez que alguém pede uma foto que não existe, o código fica registrado neste
// arquivo. Assim dá para saber exatamente quais fotos produzir, por demanda real.
const ARQUIVO_FOTOS_FALTANTES = path.join(__dirname, 'fotos-faltantes.txt');

function registrarFotoFaltante(comando, idUsuario) {
    const agora = new Date();
    const dataHora = `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR')}`;
    const linha = `${dataHora} | #${comando.codigo}-${comando.numero} | pedido por ${idUsuario}\r\n`;
    fs.appendFile(ARQUIVO_FOTOS_FALTANTES, linha, (err) => {
        if (err) console.error('Erro ao registrar foto faltante:', err.message || err);
    });
}

/**
 * Obtém o ID serializado da mensagem para citação (quote/reply).
 * Em message_create / @lid / fromMe o msg.id às vezes ainda não está pronto —
 * por isso a foto saía sem a barrinha de "Respondendo a...".
 */
async function obterIdParaCitar(msg, chatId) {
    let id = msg.id && msg.id._serialized;
    if (id) return id;

    // Aguarda o WhatsApp atribuir o ID
    for (let i = 0; i < 8; i++) {
        await aguardar(250);
        try {
            await msg.reload();
        } catch (_) {
            // ignore
        }
        id = msg.id && msg.id._serialized;
        if (id) return id;
    }

    // Último recurso: procura a mensagem recente no chat pelo texto do #codigo
    const corpo = String(msg.body || '').trim();
    if (!corpo || !client.pupPage) return null;

    try {
        const encontrado = await client.pupPage.evaluate(async (destinoChatId, textoBusca) => {
            const chat = await window.WWebJS.getChat(destinoChatId, { getAsModel: false });
            if (!chat || !chat.msgs) return null;
            const lista = chat.msgs.getModelsArray().slice(-30).reverse();
            for (const m of lista) {
                const body = String(m.body || m.caption || '');
                if (body === textoBusca || body.includes(textoBusca)) {
                    return m.id && m.id._serialized ? m.id._serialized : null;
                }
            }
            return null;
        }, chatId, corpo);
        return encontrado || null;
    } catch (_) {
        return null;
    }
}

/**
 * Envia a foto citando (respondendo) a mensagem do #codigo.
 * No WhatsApp isso aparece com a barrinha/quote da mensagem original — igual à imagem 2.
 */
async function enviarFotoComoResposta(msg, chatId, media, caption) {
    const quotedMessageId = await obterIdParaCitar(msg, chatId);
    if (!quotedMessageId) {
        throw new Error('Mensagem original sem ID para citar.');
    }

    // Se o objeto msg ainda não tinha id, preenche para APIs que dependem dele
    if (!msg.id || !msg.id._serialized) {
        msg.id = { ...(msg.id || {}), _serialized: quotedMessageId };
    }

    log(`  -> Citando mensagem ${quotedMessageId}`);

    await client.sendMessage(chatId, media, {
        caption,
        quotedMessageId,
        ignoreQuoteErrors: false
    });
}

/**
 * Atende um pedido de foto de ponta a ponta (humanização + busca + envio).
 * Não faz checagem de rate limit: quem chama decide se envia agora ou guarda em espera.
 */
async function atenderPedido(msg, chatId, idUsuario, comando) {
    const arquivoFoto = encontrarFoto(comando.codigo, comando.numero);

    if (!arquivoFoto) {
        log(`  -> Foto #${comando.codigo}-${comando.numero} NÃO encontrada na pasta. Avisando ${idUsuario}.`);
        registrarFotoFaltante(comando, idUsuario);
        await prepararRespostaHumana(chatId);
        const saudacao = await montarSaudacao(msg, idUsuario);
        await msg.reply(saudacao + escolher(MSGS_FOTO_NAO_ENCONTRADA));
        return;
    }

    try {
        await prepararRespostaHumana(chatId);
        const saudacao = await montarSaudacao(msg, idUsuario);
        const media = MessageMedia.fromFilePath(arquivoFoto);
        const caption = saudacao + escolher(LEGENDAS_FOTO)(comando.codigo, comando.numero);
        await enviarFotoComoResposta(msg, chatId, media, caption);
        registrarUso(idUsuario);
        log(`  -> Foto #${comando.codigo}-${comando.numero} enviada como RESPOSTA (arquivo: ${path.basename(arquivoFoto)}).`);
    } catch (err) {
        logErro('Erro ao enviar foto como resposta:', err.message || err);
        // Última tentativa: ainda tenta citar; só se falhar de vez manda solto (imagem 1)
        try {
            const saudacao = await montarSaudacao(msg, idUsuario);
            const media = MessageMedia.fromFilePath(arquivoFoto);
            const caption = saudacao + escolher(LEGENDAS_FOTO)(comando.codigo, comando.numero);
            const quotedMessageId = await obterIdParaCitar(msg, chatId);
            if (quotedMessageId) {
                await client.sendMessage(chatId, media, {
                    caption,
                    quotedMessageId,
                    ignoreQuoteErrors: false
                });
                registrarUso(idUsuario);
                log(`  -> Foto #${comando.codigo}-${comando.numero} enviada como RESPOSTA (2ª tentativa).`);
                return;
            }
            await client.sendMessage(chatId, media, { caption });
            registrarUso(idUsuario);
            log(`  -> Foto #${comando.codigo}-${comando.numero} enviada SEM citação (não foi possível obter ID da mensagem).`);
        } catch (err2) {
            logErro('Erro ao enviar foto:', err2.message || err2);
            const textoUsuario = mensagemErroEnvio(err2);
            await msg.reply(textoUsuario);
        }
    }
}

// QR Code no terminal para vincular seu número
client.on('qr', (qr) => {
    console.log('\n Escaneie o QR Code abaixo com o WhatsApp no seu celular:\n');
    qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
    botPronto = true;
    if (timerAguardandoReady) {
        clearTimeout(timerAguardandoReady);
        timerAguardandoReady = null;
    }
    log('Bot conectado e pronto. Aguardando comandos no formato #codigo (ex: #123)');
    tentativasReconexao = 0;
});

client.on('authenticated', () => {
    log('Sessão autenticada. Aguardando WhatsApp ficar pronto...');
    if (timerAguardandoReady) clearTimeout(timerAguardandoReady);
    timerAguardandoReady = setTimeout(() => {
        if (botPronto) return;
        logErro('WhatsApp autenticou, mas não ficou pronto a tempo. Reiniciando a sessão...');
        agendarReconexao();
    }, 60 * 1000);
});

client.on('auth_failure', (msg) => {
    botPronto = false;
    logErro('Falha na autenticação:', msg);
});

// Se a conexão com o WhatsApp cair (celular sem internet, sessão encerrada no app, etc.),
// tenta reconectar automaticamente em vez de deixar o bot parado sem avisar.
client.on('disconnected', (motivo) => {
    botPronto = false;
    logErro(`Bot desconectado (motivo: ${motivo}).`);
    agendarReconexao();
});

// Escuta mensagens do WhatsApp.
// Usamos "message_create" (e não só "message") porque o evento "message" IGNORA
// o que VOCÊ envia (fromMe). Como o bot é o seu número, digitar # no celular/Web
// não entrava no handler antigo — por isso parecia que "não respondia".
client.on('message_create', async (msg) => {
    // Evita loop: as fotos que o próprio bot envia também disparam message_create
    // (com legenda contendo #codigo). Só processamos texto puro enviado por você.
    if (msg.fromMe && msg.type !== 'chat') return;

    const chatId = msg.fromMe ? msg.to : msg.from;
    const isGroup = chatId.endsWith('@g.us');
    const chat = { id: { _serialized: chatId }, isGroup };
    const texto = (msg.body || '').trim();
    const origem = msg.fromMe ? ' (você)' : '';

    log(`Mensagem recebida de ${chatId}${isGroup ? ' (grupo)' : ''}${origem}: "${resumirTexto(texto)}"`);

    if (!(await chatEstaPermitido(chatId))) {
        log(`  -> Ignorada: chat "${chatId}" não está na lista de permitidos.`);
        return;
    }

    const comandos = processarComandos(texto);

    if (comandos.length === 0) {
        log('  -> Ignorada: não contém comando no formato #codigo.');
        return;
    }

    const listaCodigos = comandos.map((c) => `#${c.codigo}-${c.numero}`).join(', ');
    log(`  -> ${comandos.length} comando(s) reconhecido(s): ${listaCodigos}.`);

    const idUsuario = msg.fromMe
        ? (client.info && client.info.wid && client.info.wid._serialized) || chat.id._serialized
        : (msg.from || msg.author || chat.id._serialized);

    // 1 foto sai agora (se o intervalo deste usuário estiver livre). O restante vai direto
    // para a fila e é entregue automaticamente, com intervalo variável entre uma e outra.
    let guardados = 0;
    let duplicados = 0;
    for (const comando of comandos) {
        if (podeEnviarAgora(idUsuario)) {
            envioImediatoReservado.add(idUsuario);
            log(`  -> #${comando.codigo}-${comando.numero} vai sair agora (intervalo de ${idUsuario} livre).`);
            enfileirarPedido(async () => {
                try {
                    await atenderPedido(msg, chatId, idUsuario, comando);
                } finally {
                    envioImediatoReservado.delete(idUsuario);
                }
            });
            continue;
        }

        const resultado = guardarPedidoEmEspera(idUsuario, comando, msg, chatId);
        if (resultado === 'guardado') {
            guardados += 1;
        } else {
            duplicados += 1;
        }
    }

    if (guardados > 0) {
        const naFila = (pedidosEmEspera.get(idUsuario) && pedidosEmEspera.get(idUsuario).itens.length) || 0;
        log(`  -> ${guardados} pedido(s) na fila de espera de ${idUsuario} (${naFila} no total). Entrega com intervalo variável (~1 min a 2 min).`);
    }
    if (duplicados > 0) {
        log(`  -> ${duplicados} código(s) ignorado(s) (já estavam na fila de ${idUsuario}).`);
    }
});

// Reconexão automática com backoff: espera mais tempo a cada tentativa consecutiva (até um limite)
const RECONEXAO_DELAY_BASE_MS = 10 * 1000;
const RECONEXAO_DELAY_MAX_MS = 2 * 60 * 1000;
let tentativasReconexao = 0;
let reconexaoAgendada = false;
let botPronto = false;
let timerAguardandoReady = null;
let iniciandoBot = false;
let encerrando = false;

function agendarReconexao() {
    if (encerrando || reconexaoAgendada) return;
    reconexaoAgendada = true;
    botPronto = false;
    tentativasReconexao += 1;
    const delay = Math.min(RECONEXAO_DELAY_BASE_MS * tentativasReconexao, RECONEXAO_DELAY_MAX_MS);
    log(`Tentando reconectar em ${Math.round(delay / 1000)}s (tentativa ${tentativasReconexao})...`);
    setTimeout(() => {
        reconexaoAgendada = false;
        iniciarBot();
    }, delay);
}

async function iniciarBot() {
    if (encerrando || iniciandoBot) return;
    iniciandoBot = true;
    botPronto = false;
    try {
        // Se já havia browser aberto (reconexão), fecha antes de subir de novo
        if (client.pupBrowser) {
            try {
                await client.destroy();
            } catch (_) {
                // ignora se já estiver fechado
            }
        }
        await client.initialize();
    } catch (err) {
        const erro = err && err.message ? String(err.message) : String(err);
        if (erro.toLowerCase().includes('browser is already running')) {
            logErro('Erro ao iniciar o bot: já existe uma sessão do navegador em uso para este bot.');
            logErro('Feche outras instâncias do bot/Chrome que usem a pasta .wwebjs_auth e inicie novamente.');
            return;
        }
        logErro('Erro ao iniciar o bot:', erro);
        agendarReconexao();
    } finally {
        iniciandoBot = false;
    }
}

// Encerramento limpo: fecha o navegador (Chrome headless) antes de sair,
// evitando que fique um processo travado usando a sessão em .wwebjs_auth
async function encerrarComCuidado(sinal) {
    if (encerrando) return;
    encerrando = true;
    botPronto = false;
    if (timerAguardandoReady) clearTimeout(timerAguardandoReady);
    log(`Recebido ${sinal}. Encerrando o bot...`);
    try {
        await client.destroy();
    } catch (err) {
        console.error('Erro ao encerrar o cliente:', err.message || err);
    }
    process.exit(0);
}

process.on('SIGINT', () => encerrarComCuidado('SIGINT'));
process.on('SIGTERM', () => encerrarComCuidado('SIGTERM'));

validarConfiguracaoInicial();
iniciarBot();
