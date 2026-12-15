---
'pixi-marrow': patch
---

The readers stored some values as the file has them, and the runtime then read outside its arrays or drew nothing. Such a file now throws a `MarrowError` at the import.

- A mesh has at most 65,536 vertices in every format. Its triangles and its hull must fit its vertices.
- A sequence has a count and a setup index that are not below 0, and at most 32,767 digits. Its start must give each frame a region name of its own.
- A deform key of a binary 4.3 file must stay inside its attachment.
- An atlas page needs a size above 0, and each number of a region must be a 32-bit integer.
- `sniffSkeleton` throws a `MarrowError` for parsed JSON that is no object. Before, it threw a `TypeError`.
- `importSkeleton` takes the version of JSON text from the parsed file, not from the first field with the name `spine`.
