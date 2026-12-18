# XML schemas

Used only by `npm run validate:formats`. They are not part of the plugin.

Vendored here:

| Files | Source | Licence |
|---|---|---|
| `gexf/*.xsd` (GEXF 1.3) | https://github.com/gephi/gexf, `specs/1.3` | CC BY 4.0 (the repository's licence), by the GEXF Working Group |
| `w3c/xlink.xsd` | W3C, XLink schema | W3C Document License |
| `w3c/xml.xsd` | https://www.w3.org/2001/xml.xsd | W3C Document License |

The `schemaLocation` in `xlink.xsd` points at the local `xml.xsd`.

Not vendored: the GraphML schemas, `graphml.xsd` and `graphml-structure.xsd`, as their
licence is unconfirmed. The script downloads them into `../xsd-cache/`, which git ignores,
from http://graphml.graphdrawing.org/xmlns/1.0/, or else from the mirror in
https://github.com/YaccConstructor/QuickGraph. If neither answers, it skips the GraphML
schema check and says so.
