export function _recomputeCenterlineMetrics() {
  this.normals = this._calculateNormals(this.centerline);
  this.segmentLengths = [];
  this.cumulativeDistances = [0];
  for (let i = 1; i < this.centerline.length; i++) {
    const dx = this.centerline[i].x - this.centerline[i - 1].x;
    const dz = this.centerline[i].z - this.centerline[i - 1].z;
    const len = Math.sqrt(dx * dx + dz * dz);
    this.segmentLengths.push(len);
    this.cumulativeDistances.push(this.cumulativeDistances[i - 1] + len);
  }
  this.totalLength = this.cumulativeDistances[this.cumulativeDistances.length - 1];
}

export function _buildCenteredEdges() {
  this.leftPoints = [];
  this.rightPoints = [];
  for (let i = 0; i < this.centerline.length; i++) {
    const p = this.centerline[i];
    const n = this.normals[i];
    const halfWidth = this._getWidthAtDistance(this.cumulativeDistances[i]) / 2;
    this.leftPoints.push({
      x: p.x + n.nx * halfWidth,
      z: p.z + n.nz * halfWidth,
      y: p.y,
    });
    this.rightPoints.push({
      x: p.x - n.nx * halfWidth,
      z: p.z - n.nz * halfWidth,
      y: p.y,
    });
  }
}

export function _buildFastLaneCenteredEdges(trackPoints) {
  const worldTrack = (trackPoints || []).map(p => ({ x: p.x, z: -p.z }));
  const midIdx = Math.floor(this.centerline.length / 2);
  const midPoint = this.centerline[midIdx];
  const midNormal = this.normals[midIdx];
  const midFastHalfWidth = this._getWidthAtDistance(this.cumulativeDistances[midIdx]) * this.workingLaneStart / 2;
  const leftFastEdge = {
    x: midPoint.x + midNormal.nx * midFastHalfWidth,
    z: midPoint.z + midNormal.nz * midFastHalfWidth,
  };
  const rightFastEdge = {
    x: midPoint.x - midNormal.nx * midFastHalfWidth,
    z: midPoint.z - midNormal.nz * midFastHalfWidth,
  };
  const leftIsInner = this._distanceToPolyline(leftFastEdge, worldTrack) <
    this._distanceToPolyline(rightFastEdge, worldTrack);

  this.leftPoints = [];
  this.rightPoints = [];
  for (let i = 0; i < this.centerline.length; i++) {
    const p = this.centerline[i];
    const n = this.normals[i];
    const width = this._getWidthAtDistance(this.cumulativeDistances[i]);
    const fastHalfWidth = width * this.workingLaneStart / 2;
    const outerOffset = width - fastHalfWidth;

    if (leftIsInner) {
      this.leftPoints.push({
        x: p.x + n.nx * fastHalfWidth,
        z: p.z + n.nz * fastHalfWidth,
        y: p.y,
      });
      this.rightPoints.push({
        x: p.x - n.nx * outerOffset,
        z: p.z - n.nz * outerOffset,
        y: p.y,
      });
    } else {
      this.leftPoints.push({
        x: p.x + n.nx * outerOffset,
        z: p.z + n.nz * outerOffset,
        y: p.y,
      });
      this.rightPoints.push({
        x: p.x - n.nx * fastHalfWidth,
        z: p.z - n.nz * fastHalfWidth,
        y: p.y,
      });
    }
  }
}

export function _buildInnerAnchoredEdges(trackPoints, centeredReferenceCenterline) {
  const fullLeft = [];
  const fullRight = [];
  const centeredLeft = [];
  const centeredRight = [];
  const centeredNormals = this._calculateNormals(centeredReferenceCenterline || this.centerline);
  for (let i = 0; i < this.centerline.length; i++) {
    const p = this.centerline[i];
    const n = this.normals[i];
    const halfWidth = this.width / 2;
    fullLeft.push({ x: p.x + n.nx * halfWidth, z: p.z + n.nz * halfWidth, y: p.y });
    fullRight.push({ x: p.x - n.nx * halfWidth, z: p.z - n.nz * halfWidth, y: p.y });

    const centeredPoint = (centeredReferenceCenterline || this.centerline)[i];
    const centeredNormal = centeredNormals[i];
    const width = this._getWidthAtDistance(this.cumulativeDistances[i]);
    const variableHalfWidth = width / 2;
    centeredLeft.push({
      x: centeredPoint.x + centeredNormal.nx * variableHalfWidth,
      z: centeredPoint.z + centeredNormal.nz * variableHalfWidth,
      y: centeredPoint.y,
    });
    centeredRight.push({
      x: centeredPoint.x - centeredNormal.nx * variableHalfWidth,
      z: centeredPoint.z - centeredNormal.nz * variableHalfWidth,
      y: centeredPoint.y,
    });
  }

  const worldTrack = (trackPoints || []).map(p => ({ x: p.x, z: -p.z }));
  const midIdx = Math.floor(this.centerline.length / 2);
  const leftIsInner = this._distanceToPolyline(fullLeft[midIdx], worldTrack) <
    this._distanceToPolyline(fullRight[midIdx], worldTrack);

  this.leftPoints = [];
  this.rightPoints = [];
  const anchoredCenterline = [];
  for (let i = 0; i < this.centerline.length; i++) {
    const inner = leftIsInner ? fullLeft[i] : fullRight[i];
    const fullOuter = leftIsInner ? fullRight[i] : fullLeft[i];
    const centeredInner = leftIsInner ? centeredLeft[i] : centeredRight[i];
    const centeredOuter = leftIsInner ? centeredRight[i] : centeredLeft[i];
    const dx = fullOuter.x - inner.x;
    const dz = fullOuter.z - inner.z;
    const len = Math.hypot(dx, dz) || 1;
    const width = this._getWidthAtDistance(this.cumulativeDistances[i]);
    const anchoredOuter = {
      x: inner.x + (dx / len) * width,
      z: inner.z + (dz / len) * width,
      y: inner.y,
    };
    const factor = this._getWidthAnchorFactor(this.cumulativeDistances[i]);
    const inset = Math.min(width, Math.max(0, this.widthAnchorInnerInset || 0));
    const anchoredInner = {
      x: inner.x + (dx / len) * inset,
      z: inner.z + (dz / len) * inset,
      y: inner.y,
    };
    const finalInner = this._lerpPoint(centeredInner, anchoredInner, factor);
    const finalOuter = this._lerpPoint(centeredOuter, anchoredOuter, factor);

    this.leftPoints.push(leftIsInner ? finalInner : finalOuter);
    this.rightPoints.push(leftIsInner ? finalOuter : finalInner);
    anchoredCenterline.push(this._lerpPoint(finalInner, finalOuter, 0.5));
  }

  this.centerline = anchoredCenterline;
  this._recomputeCenterlineMetrics();
}

export function _assignInnerOuterEdges(trackPoints) {
  if (!this.leftPoints || !this.rightPoints || !trackPoints || trackPoints.length === 0) return;

  const worldTrack = trackPoints.map(p => ({ x: p.x, z: -p.z }));
  const midIdx = Math.floor(this.centerline.length / 2);
  const leftMidPt = this.leftPoints[midIdx];
  const rightMidPt = this.rightPoints[midIdx];
  const leftToTrack = this._distanceToPolyline(leftMidPt, worldTrack);
  const rightToTrack = this._distanceToPolyline(rightMidPt, worldTrack);

  this.innerEdge = leftToTrack < rightToTrack ? this.leftPoints : this.rightPoints;
  this.outerEdge = leftToTrack < rightToTrack ? this.rightPoints : this.leftPoints;
}

export function _getWidthAnchorFactor(dist) {
  if (this.widthAnchorStartDistance === null && this.widthAnchorEndDistance === null) return 1;

  const transition = Math.max(1, this.widthAnchorTransitionDistance);
  const start = this.widthAnchorStartDistance ?? -Infinity;
  const end = this.widthAnchorEndDistance ?? Infinity;
  if (dist <= start - transition || dist >= end + transition) return 0;
  if (dist >= start && dist <= end) return 1;

  if (dist < start) {
    const t = Math.max(0, Math.min(1, (dist - (start - transition)) / transition));
    return t * t * (3 - 2 * t);
  }

  const t = Math.max(0, Math.min(1, ((end + transition) - dist) / transition));
  return t * t * (3 - 2 * t);
}
