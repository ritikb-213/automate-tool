# Move TaskFixer to Oracle Cloud Always Free

## Free limits (checked 31 Dec 2026)
- Arm (A1) server: 2 CPU and 12 GB RAM in total, 200 GB disk, 10 TB outbound data a month.
- A card is needed at signup. Stay on the Free account (do not "Upgrade to Pay As You Go") so you cannot be billed.
- Oracle may reclaim an idle server: over 7 days, CPU (95th percentile), network and memory all under 20%.
  A lightly used TaskFixer can match this. Watch for Oracle's emails.
- "Out of capacity" can appear when creating the server; try again later or another availability domain.
- Oracle halved these limits in June 2026 and can change them again. TiDB keeps the accounts, so you can move.

## Steps
1. Sign up at cloud.oracle.com (choose a home region near your users; it cannot be changed).
2. Create an instance: Ubuntu 24.04, shape VM.Standard.A1.Flex, 2 OCPU, 12 GB, with your SSH key.
3. In the subnet's security list allow incoming TCP 80 and 443 (and UDP 443). Keep 22 for your own IP only.
4. Get a free name at duckdns.org and point it to the server's public IP.
5. Connect with SSH and run:

       sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git
       sudo iptables -I INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
       sudo iptables -I INPUT -p udp --dport 443 -j ACCEPT
       sudo netfilter-persistent save
       git clone <your repository address> taskfixer && cd taskfixer
       cp deploy/.env.example deploy/.env && chmod 600 deploy/.env && nano deploy/.env

6. **Suspend the Render service first.** Two running copies on one database overwrite each other.
7. Start:  sudo docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
8. Open https://your-name.duckdns.org , sign in, and log in to OpusMaker once on Sign-ins.
   Add project folders again (they are not stored in the database).

## Everyday
- Update after a push:  git pull, then the command from step 7. (No automatic deploy as on Render.)
- Logs:    sudo docker compose -f deploy/docker-compose.yml --env-file deploy/.env logs -f --tail 100
- Status:  the same with `ps` (shows "healthy").
- Go back: run the same with `down`, then resume the Render service.
- If you use Google sign-in, add https://your-name.duckdns.org/api/auth/google/callback in Google Console.
- Keep Ubuntu updated: sudo apt-get update && sudo apt-get upgrade
