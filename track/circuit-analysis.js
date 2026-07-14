/**
 * track/circuit-analysis.js — centreline analysis (normals, curvature, speed profile,
 * corner classification, chicane detection), extracted verbatim from circuit-loader.js and
 * re-installed on CircuitLoader.prototype via Object.assign. Behaviour-preserving
 * (this-bound; references this._scan* helpers that remain on the prototype).
 */

export function calculateNormals(points) {
    // Calculate normals for barrier placement
    const normals = [];
    const n = points.length;
    
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const next = points[(i + 1) % n];
      const prev = points[(i - 1 + n) % n];
      
      const dx1 = p.x - prev.x;
      const dz1 = p.z - prev.z;
      const len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1) || 1;
      
      const dx2 = next.x - p.x;
      const dz2 = next.z - p.z;
      const len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
      
      const avgDx = dx1 / len1 + dx2 / len2;
      const avgDz = dz1 / len1 + dz2 / len2;
      const avgLen = Math.sqrt(avgDx * avgDx + avgDz * avgDz) || 1;
      
      normals.push({
        nx: -avgDz / avgLen,
        nz: avgDx / avgLen
      });
    }
    
    return normals;
}
  
export function computeCurvature(points) {
    const n = points.length;
    const raw = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const prev = points[(i - 1 + n) % n];
      const curr = points[i];
      const next = points[(i + 1) % n];

      // Incoming and outgoing direction vectors
      const dx1 = curr.x - prev.x;
      const dz1 = curr.z - prev.z;
      const dx2 = next.x - curr.x;
      const dz2 = next.z - curr.z;

      const len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1) || 1;
      const len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;

      // Normalized directions
      const ndx1 = dx1 / len1, ndz1 = dz1 / len1;
      const ndx2 = dx2 / len2, ndz2 = dz2 / len2;

      // Angle between them via cross product magnitude
      const cross = Math.abs(ndx1 * ndz2 - ndz1 * ndx2);
      const segLen = (len1 + len2) / 2;

      raw[i] = segLen > 0.001 ? cross / segLen : 0;
    }

    // Smooth over a 7-point window
    const windowSize = 7;
    const half = Math.floor(windowSize / 2);
    const smoothed = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = -half; j <= half; j++) {
        sum += raw[(i + j + n) % n];
      }
      smoothed[i] = sum / windowSize;
    }

    return smoothed;
}

export function calculateSpeedProfile(points, curvature) {
    // Calculate estimated car speeds based on curvature
    // Returns speed in km/h for each point
    const n = points.length;
    const speeds = new Float64Array(n);
    const variationAt = (index, salt) => {
      const value = Math.sin((index + 1) * 12.9898 + salt) * 43758.5453;
      return value - Math.floor(value);
    };
    
    for (let i = 0; i < n; i++) {
      const c = curvature[i];
      const variation = variationAt(i, 78.233);
      
      // Convert curvature to approximate radius
      // curvature = 1/radius (approximately)
      const radius = c > 0.0001 ? 1.0 / c : 1000;
      
      // Cornering speeds based on radius (simplified physics)
      // v = sqrt(μ * g * r) where μ is grip coefficient
      // Using typical open-wheel values and scaling for gameplay
      let speed;
      
      if (c <= 0.005) {
        // Straight or very gentle curve - max speed
        speed = 300 + variation * 20; // 300-320 km/h
      } else if (c <= 0.01) {
        // Gentle curve
        speed = 250 + variation * 30; // 250-280 km/h
      } else if (c <= 0.04) {
        // Medium corner
        // Speed decreases with curvature
        const t = (c - 0.01) / 0.03; // 0 to 1
        speed = 250 - t * 100 + variation * 20; // 150-250 km/h
      } else if (c <= 0.12) {
        // Sharp corner
        const t = (c - 0.04) / 0.08; // 0 to 1
        speed = 150 - t * 70 + variation * 15; // 80-150 km/h
      } else {
        // Hairpin
        const t = Math.min((c - 0.12) / 0.1, 1.0); // 0 to 1
        speed = 100 - t * 40 + variation * 10; // 60-100 km/h
      }
      
      speeds[i] = Math.max(60, Math.min(320, speed));
    }
    
    // Smooth speeds to simulate acceleration/braking
    const smoothed = new Float64Array(n);
    const windowSize = 5;
    const half = Math.floor(windowSize / 2);
    
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let count = 0;
      for (let j = -half; j <= half; j++) {
        const idx = (i + j + n) % n;
        sum += speeds[idx];
        count++;
      }
      smoothed[i] = sum / count;
    }
    
    return smoothed;
}

export function classifyCorners(points, curvature, speeds) {
    // Detect and classify corner sequences
    const n = points.length;
    const corners = [];
    
    let inCorner = false;
    let cornerStart = 0;
    let maxCurvature = 0;
    let cornerSum = 0;
    let cornerCount = 0;
    
    for (let i = 0; i < n + 30; i++) {
      const idx = i % n;
      const c = curvature[idx];
      const isCorner = c > 0.008;
      
      if (isCorner && !inCorner) {
        // Start of corner
        inCorner = true;
        cornerStart = idx;
        maxCurvature = c;
        cornerSum = c;
        cornerCount = 1;
      } else if (isCorner && inCorner) {
        // Continuing corner
        maxCurvature = Math.max(maxCurvature, c);
        cornerSum += c;
        cornerCount++;
      } else if (!isCorner && inCorner) {
        // End of corner
        inCorner = false;
        const cornerEnd = (idx - 1 + n) % n;
        const cornerLen = cornerCount;
        
        if (cornerLen >= 3 && maxCurvature > 0.012) {
          // Calculate corner properties
          const avgCurvature = cornerSum / cornerCount;
          const midIdx = (cornerStart + Math.floor(cornerLen / 2)) % n;
          
          // Calculate direction change
          const startPoint = points[cornerStart];
          const midPoint = points[midIdx];
          const endPoint = points[cornerEnd];
          
          const dx1 = midPoint.x - startPoint.x;
          const dz1 = midPoint.z - startPoint.z;
          const dx2 = endPoint.x - midPoint.x;
          const dz2 = endPoint.z - midPoint.z;
          
          const angle1 = Math.atan2(dz1, dx1);
          const angle2 = Math.atan2(dz2, dx2);
          let angleDiff = angle2 - angle1;
          
          // Normalize to [-PI, PI]
          while (angleDiff > Math.PI) angleDiff -= 2 * Math.PI;
          while (angleDiff < -Math.PI) angleDiff += 2 * Math.PI;
          
          const absAngleDiff = Math.abs(angleDiff);
          const direction = angleDiff > 0 ? 1 : -1; // 1 = left, -1 = right
          
          // Calculate average speed through corner
          let speedSum = 0;
          for (let j = 0; j < cornerLen; j++) {
            const sIdx = (cornerStart + j) % n;
            speedSum += speeds[sIdx];
          }
          const avgSpeed = speedSum / cornerLen;
          
          // Classify corner type
          let type = 'medium';
          if (maxCurvature > 0.12 && absAngleDiff > 2.5) {
            type = 'hairpin';
          } else if (maxCurvature > 0.08 && cornerLen > 15) {
            type = 'sharp';
          } else if (avgSpeed > 220 && maxCurvature < 0.04) {
            type = 'fast';
          } else if (cornerLen > 30 && avgCurvature < 0.03) {
            type = 'sweeper';
          } else if (cornerLen < 12 && maxCurvature > 0.06) {
            type = 'chicane_apex';
          }
          
          corners.push({
            startIdx: cornerStart,
            endIdx: cornerEnd,
            apexIdx: midIdx,
            type: type,
            direction: direction,
            maxCurvature: maxCurvature,
            avgCurvature: avgCurvature,
            avgSpeed: avgSpeed,
            angleChange: absAngleDiff,
            length: cornerLen
          });
        }
      }
    }
    
    return corners;
}

export function detectChicanes(corners, points) {
    // Find left-right or right-left corner pairs (chicanes)
    const chicanes = [];
    
    for (let i = 0; i < corners.length - 1; i++) {
      const c1 = corners[i];
      const c2 = corners[i + 1];
      
      // Check if corners are opposite directions
      if (c1.direction !== c2.direction) {
        // Calculate distance between corners
        const p1 = points[c1.endIdx];
        const p2 = points[c2.startIdx];
        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        
        // Check if they're close enough to be a chicane (50-120m)
        if (dist > 20 && dist < 120) {
          // Check if both are relatively sharp
          if (c1.maxCurvature > 0.04 || c2.maxCurvature > 0.04) {
            chicanes.push({
              entryCorner: c1,
              exitCorner: c2,
              startIdx: c1.startIdx,
              endIdx: c2.endIdx,
              apex1Idx: c1.apexIdx,
              apex2Idx: c2.apexIdx,
              distance: dist,
              avgSpeed: (c1.avgSpeed + c2.avgSpeed) / 2,
              type: c1.avgSpeed > 150 ? 'high_speed' : 'low_speed'
            });
          }
        }
      }
    }
    
    return chicanes;
}
