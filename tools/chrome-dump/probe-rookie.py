import rookiepy

hosts = [
    "centumth.com",
    "majoritygame.com",
    "maptap.gg",
    "magnitudle.com",
    "topfivetrivia.com",
    "trivmount.com",
]
try:
    cookies = rookiepy.chrome(hosts)
    print("count", len(cookies))
    for c in cookies[:20]:
        print(c.get("domain"), c.get("name"), (c.get("value") or "")[:24])
except Exception as e:
    print("chrome ERR", type(e).__name__, e)

try:
    cookies = rookiepy.edge(hosts)
    print("edge count", len(cookies))
except Exception as e:
    print("edge ERR", type(e).__name__, e)
