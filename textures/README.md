# F1 Racing Simulator — PBR Texture Collection
    
## Texture Sets

| Folder | Material | Maps | Roughness | Metalness |
|--------|----------|------|-----------|-----------|
| 01_grass/ | Racing Grass | albedo, normal, roughness, ao | 0.80–0.89 | 0.0 |
| 02_rosso_corsa/ | Ferrari Red Paint | albedo, normal, roughness, metalness | 0.06–0.09 | 0.8 |
| 03_asphalt/ | Racing Circuit Asphalt | albedo, normal, roughness, ao | 0.42–0.57 | 0.0 |
| 04_curbs_red/ | Concrete Curbs (Red) | albedo, normal, roughness, ao | 0.73–0.85 | 0.0 |
| 04_curbs_white/ | Concrete Curbs (White) | albedo, normal, roughness, ao | 0.73–0.85 | 0.0 |
| 05_carbon_fiber/ | Carbon Fiber Twill | albedo, normal, roughness, metalness | 0.19–0.26 | 0.0 |
| 06_tire_rubber/ | F1 Slick Tire | albedo, normal, roughness, ao | 0.88–0.95 | 0.0 |
| 07_brushed_aluminum/ | Wheel Rim Aluminum | albedo, normal, roughness, metalness | 0.23–0.33 | 1.0 |

## Technical Specs

- Resolution: 1024×1024 (scalable to 4096×4096)
- Format: PNG (lossless)
- Tiling: Seamless on all edges
- Color Space: sRGB for albedo, Linear for normal/roughness/ao/metalness
- Normal Format: OpenGL (+Y up)
- PBR Workflow: Metallic/Roughness (Three.js MeshStandardMaterial compatible)

## Usage with Three.js

```javascript
const loader = new THREE.TextureLoader();
const material = new THREE.MeshStandardMaterial({
  map: loader.load('01_grass/albedo.png'),
  normalMap: loader.load('01_grass/normal.png'),
  roughnessMap: loader.load('01_grass/roughness.png'),
  aoMap: loader.load('01_grass/ao.png'),
  roughness: 0.85,
  metalness: 0.0,
});
// Set albedo color space
material.map.colorSpace = THREE.SRGBColorSpace;
// Enable seamless tiling
material.map.wrapS = material.map.wrapT = THREE.RepeatWrapping;
```
