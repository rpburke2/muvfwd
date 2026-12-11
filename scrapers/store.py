"""Talks to Supabase through its REST API (PostgREST). Uses the service key, so keep it secret."""
import requests


class Store:
    def __init__(self, url, service_key):
        self.base = url.rstrip("/") + "/rest/v1"
        self.session = requests.Session()
        self.session.headers.update({
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        })

    @staticmethod
    def _check(res):
        if not res.ok:
            raise RuntimeError(f"Supabase {res.status_code}: {res.text[:300]}")
        return res

    def select(self, table, **params):
        return self._check(self.session.get(f"{self.base}/{table}", params=params, timeout=60)).json()

    def select_all(self, table, page=1000, **params):
        """Supabase returns at most 1000 rows per request, so page through."""
        rows, offset = [], 0
        while True:
            batch = self.select(table, limit=page, offset=offset, **params)
            rows += batch
            if len(batch) < page:
                return rows
            offset += page

    def upsert(self, table, rows, on_conflict, ignore_duplicates=False, batch=400):
        """Insert rows; on a clash, update the columns given (or skip the row if ignoring).
        Every row must have the same keys."""
        mode = "ignore-duplicates" if ignore_duplicates else "merge-duplicates"
        for i in range(0, len(rows), batch):
            self._check(self.session.post(
                f"{self.base}/{table}", params={"on_conflict": on_conflict},
                headers={"Prefer": f"resolution={mode},return=minimal"},
                json=rows[i:i + batch], timeout=120))

    def rpc(self, name, args):
        return self._check(self.session.post(f"{self.base}/rpc/{name}", json=args, timeout=120)).json()
