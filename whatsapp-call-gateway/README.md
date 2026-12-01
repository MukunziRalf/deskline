# Deskline WhatsApp Calling Gateway

This service terminates Meta WhatsApp Calling API WebRTC sessions and bridges
speech turns to the Deskline AI agent. Deploy it separately from Deskline on a
host with a public address and inbound UDP support; HTTP-only/serverless hosting
does not provide the media transport required for calls.

## Requirements

- A WhatsApp Business phone number connected to Cloud API (not the WhatsApp
  Business mobile app).
- Meta app subscribed to the `messages` and `calls` webhook fields, with
  WhatsApp messaging permissions.
- Calling enabled in the number's Meta calling settings. Meta requires the
  business to meet Calling API account eligibility requirements.
- A production business phone number with a daily messaging limit of at least
  2,000 unique recipients for Calling API use; test numbers and sandbox
  accounts have separate rules.
- A public gateway host with UDP ports `10000-20000` reachable. Allow outbound
  HTTPS to Meta Graph API and the Deskline server.
- For business-initiated calls, the customer must have granted call permission
  unless Meta has enabled the applicable quality-based calling model for the
  number. Availability and country restrictions are controlled by Meta.

## Environment

Set these variables in the gateway's secret manager:

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | Meta Cloud API access token |
| `WHATSAPP_PHONE_NUMBER_ID` | Cloud API phone number ID |
| `WHATSAPP_CALL_GATEWAY_SECRET` | Shared secret matching Deskline |
| `WHATSAPP_GRAPH_API_VERSION` | Graph API version, such as `v27.0` |
| `DESKLINE_API_URL` | Public Deskline base URL |
| `PORT` | Optional HTTP port; defaults to `8080` |

Set the same `WHATSAPP_CALL_GATEWAY_URL` (gateway base URL) and
`WHATSAPP_CALL_GATEWAY_SECRET` in Deskline's server secrets. Do not send these
secrets to the browser or commit them to source control.

## Run with Docker

Build the image from this directory and run it with UDP ports published, for
example:

```sh
docker build -t deskline-whatsapp-call-gateway .
docker run --env-file .env -p 8080:8080/tcp -p 10000-20000:10000-20000/udp deskline-whatsapp-call-gateway
```

Configure Meta's webhook URL to the Deskline URL shown in **AI Phone & Chat**,
using the same verify token in `WHATSAPP_VERIFY_TOKEN`. Subscribe to both
`messages` and `calls`. The gateway is invoked server-to-server by Deskline;
Meta must not point its webhook directly at the gateway.

For a local Docker run, copy `.env.example` to `.env` and set each value in
your secret manager or local untracked environment file.

## Call behavior

Incoming user-initiated calls are answered by the AI and appear in Deskline's
Calls & Messages inbox as WhatsApp Call conversations. Staff can start an
outgoing WhatsApp call from a WhatsApp message thread when Meta call permissions
and account availability allow it. Speech is transcribed and answered as
turn-based audio; this is not a continuous full-duplex live voice model.

The service keeps active WebRTC sessions in memory. Restarting the gateway
disconnects active calls. Check `/health` after deployment before enabling
calling in Meta.
