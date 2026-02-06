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

2. As fotos ficam **diretamente** dentro da pasta: **`C:\Fotos Site\Fotos Seven`** (configure em `index.js` se precisar mudar).

## Estrutura das fotos

As fotos ficam dentro de `Fotos Seven` com o nome no formato **codigo-numero.ext**:

```
C:\Fotos Site\Fotos Seven\
  123-1.jpg
  123-2.png
  45-1.jpg
  ...
```

**Exemplos:**

| Comando   | Arquivo na pasta Fotos Seven      |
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

4. Quando alguém enviar, por exemplo, `#123-1` em um chat onde o seu número está, o bot envia a foto correspondente (`fotos/123/1.jpg` ou outra extensão).

## Observações

- O bot usa a mesma conexão do **WhatsApp Web**: ele “conversa” como se fosse você no navegador.
- As mensagens são lidas e respondidas pelo bot apenas quando o texto for no formato `#número-número`.
- A pasta `.wwebjs_auth` guarda a sessão; não apague se quiser manter o login.

## Resumo dos comandos

- Qualquer mensagem no formato **#CODIGO-NUMERO** (ex: `#123-1`) faz o bot enviar a foto correspondente da pasta `fotos/CODIGO/NUMERO.ext`.

Se a foto não existir, o bot responde avisando que não encontrou o arquivo.
