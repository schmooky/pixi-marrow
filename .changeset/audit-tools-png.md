---
'pixi-marrow': minor
---

`decodePng` refuses an image of more than 8192 by 8192 pixels before it unpacks anything. It stops to unpack at the number of bytes that the size of the image needs. So a small file can no longer make it use gigabytes of memory. A third argument, `maxPixels`, sets another limit. `pixi-marrow outlines` reads a page image up to the size that its atlas states.
