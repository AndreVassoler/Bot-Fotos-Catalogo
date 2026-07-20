# Bot Disparo de Foto – WhatsApp

Bot para WhatsApp que usa **o seu número** (via WhatsApp Web) e envia fotos do seu PC quando alguém digita um comando no formato **#código-número** (ex: `#123-1`).

## Requisitos

- **Node.js** 18 ou superior
- **WhatsApp** no celular (para escanear o QR Code na primeira vez)

## Instalação

1. Abra o terminal na pasta do projeto e instale as dependências:

```bash
npm install
```

2. As fotos ficam **diretamente** dentro da pasta: **`C:\Fotos Bot Catalogo`**.
   - Para mudar sem editar código, use variável de ambiente `PASTA_FOTOS`.

## Estrutura das fotos

As fotos ficam dentro de `Fotos Bot Catalogo` com o nome no formato **codigo-numero.ext**:

```
C:\Fotos Bot Catalogo\
  123-1.jpg
  123-2.png
  45-1.jpg
  ...
```

**Exemplos:**

| Comando   | Arquivo na pasta Fotos Bot Catalogo |
|-----------|------------------------------------|
| `#123-1`  | `123-1.jpg` (ou .png, .gif, .webp) |
| `#123-2`  | `123-2.png`                        |
| `#45-1`   | `45-1.jpg`                         |

Extensões aceitas: `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`.

## Como usar

1. No terminal, execute:

```bash
npm start
```

2. Na **primeira vez**, aparecerá um **QR Code** no terminal. Abra o WhatsApp no celular:
   - **Android:** Menu (⋮) → Aparelhos conectados → Conectar um aparelho
   - **iPhone:** Ajustes → Aparelhos conectados → Conectar um aparelho

3. Escaneie o QR Code. Depois disso, a sessão fica salva e você não precisa escanear de novo (a menos que saia do WhatsApp Web ou limpe os dados).

4. Quando alguém enviar, por exemplo, `#123-1` em um chat permitido, o bot envia a foto correspondente (`123-1.jpg` ou outra extensão suportada).

## Configurações (arquivo .env)

As configurações ficam no arquivo **`.env`** na pasta do bot (copie o `.env.example` como modelo). O bot **não inicia sem ele**.

- `CHATS_PERMITIDOS`: lista de IDs de chats que o bot deve atender, separados por vírgula (**obrigatório**).
  - Grupos terminam com `@g.us` e conversas privadas com `@c.us`.
  - Se vazio (`CHATS_PERMITIDOS=`), o bot responde em qualquer chat (não recomendado).
  - Para descobrir o ID de um chat novo, veja o log `Mensagem recebida de ...` no terminal.
- `PASTA_FOTOS`: caminho absoluto da pasta com as imagens (opcional).  
  Exemplo: `PASTA_FOTOS=D:\MinhaPasta\Fotos`
- `DEBUG`: defina como `1` para logs extras de diagnóstico (opcional).

Exemplo de `.env`:

```
CHATS_PERMITIDOS=554497220050-1530625715@g.us,554498981882@c.us
PASTA_FOTOS=C:\Fotos Bot Catalogo
```

## Observações

- O bot usa a mesma conexão do **WhatsApp Web**: ele “conversa” como se fosse você no navegador.
- As mensagens são lidas e respondidas pelo bot apenas quando o texto for no formato `#número-número`.
- A pasta `.wwebjs_auth` guarda a sessão; não apague se quiser manter o login.
- Se aparecer erro de sessão em uso (`browser is already running`), feche outras instâncias do bot e inicie novamente.
- **Fila de pedidos:** o bot atende um pedido de foto por vez, mesmo que várias pessoas peçam ao mesmo tempo, com um intervalo extra entre um pedido e o próximo. Isso deixa a resposta mais lenta em momentos de pico, mas reduz o risco de bloqueio do número por comportamento automatizado.
- **Pedidos em espera:** cada pessoa recebe 1 foto por minuto. Se pedir mais de uma no mesmo minuto, os pedidos extras (até 3) ficam guardados e são entregues automaticamente, um por minuto, sem precisar pedir de novo. Acima de 3 pedidos guardados, o bot avisa (uma única vez) para mandar o restante mais tarde.
- **"Visto" e "digitando...":** antes de responder, o bot simula alguém lendo a mensagem e digitando, para parecer menos automático.
- **Vários códigos por mensagem:** uma mensagem como `#123 #456` atende os dois códigos (máximo de 3 por mensagem). O primeiro sai na hora e os demais são entregues automaticamente, um por minuto.
- **`fotos-faltantes.txt`:** toda foto pedida que não existe na pasta fica registrada neste arquivo (código, data e quem pediu) — útil para saber quais fotos produzir.
- **`bot.log`:** tudo que aparece no terminal também é gravado neste arquivo, para consultar depois que a janela fechar.

## Resumo dos comandos

- Qualquer mensagem no formato **#CODIGO** ou **#CODIGO-NUMERO** (ex: `#123-1`) faz o bot enviar a foto correspondente em `C:\Fotos Bot Catalogo` (arquivo `CODIGO-1.ext` ou nome que termine com `-CODIGO-1`).

Se a foto não existir, o bot responde avisando que não encontrou o arquivo.
