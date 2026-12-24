# Qotion at home: one Mac, Tailscale, your own login server

`install.sh` runs Qotion, its database and [Pocket ID](https://pocket-id.org) (sign-in with a passkey) in Docker or OrbStack, and gives each an https address that only devices in your tailnet can open. It does not use Tailscale Funnel or change anything Tailscale already serves.

You need Docker or OrbStack, and Tailscale with **MagicDNS** and **HTTPS Certificates** on ([admin console → DNS](https://login.tailscale.com/admin/dns)). The build needs about 10 GB free for a while.

```sh
git clone https://github.com/CWMChapman/qotion.git ~/qotion
~/qotion/deploy/home/install.sh
```

**Update:** back up first (below), then `cd ~/qotion && git pull && deploy/home/install.sh`. It keeps your secrets, addresses and data.

**Stop / start:** `cd ~/qotion/deploy/home`, then `docker compose stop` / `docker compose up -d`.

**Secrets** are in `.env` and `pocket-id.env` in this folder. Git ignores them. Without `pocket-id.env` a Pocket ID backup cannot be opened.

**Back up**, from this folder, to a disk that is not this Mac's:

```sh
docker compose exec -T db pg_dump -U tn -Fc tn > qotion.dump
docker compose stop pocket-id && docker compose cp pocket-id:/app/data pocket-id-data; docker compose start pocket-id
```

and keep `~/qotion-data/files`, `.env` and `pocket-id.env` with them.

**Locked out of Pocket ID?** `docker compose exec pocket-id /app/pocket-id one-time-access-token <username>` prints a sign-in link.

**Remove:** `docker compose down` keeps the data (`down -v` deletes it). Then turn off the two addresses with `tailscale serve --https=<port> off`; the ports are `HOME_HTTPS_PORT` and `POCKET_ID_HTTPS_PORT` in `.env`.
