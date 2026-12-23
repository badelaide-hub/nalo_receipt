# NALO Receipts, packed to run the same on any server.
#   docker compose up -d --build     (README, "Put it online")
FROM python:3.14-slim

# WeasyPrint draws the PDF with these three
RUN apt-get update \
 && apt-get install -y --no-install-recommends libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt
COPY . .

# /data is the one folder that is kept: the receipts, the key that signs them, the backups.
# NALO_SIGN_IN=required: this image never starts without staff sign-in.
# FORWARDED_ALLOW_IPS: believe "this came in over https" only from a proxy on the same machine.
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 XDG_CACHE_HOME=/tmp \
    NALO_SIGN_IN=required \
    NALO_DB_PATH=/data/receipts.db \
    NALO_SIGNING_KEY_FILE=/data/signing.key \
    FORWARDED_ALLOW_IPS=127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16

# One process on purpose: receipts.py hands out numbers one at a time inside it.
# No access log: the addresses of check pages hold receipts' secret codes.
USER 1000:1000
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--no-server-header"]
