// utils/geometry.js

// Funcție utilitară pentru distanță
function getDistance(p1, p2) {
    return Math.sqrt(Math.pow(p1.lat - p2.lat, 2) + Math.pow(p1.lng - p2.lng, 2));
}

export function autoSortSegments(segments) {
    if (!segments || segments.length <= 1) return segments;

    // Clonăm pentru a nu muta referințele originale
    const sorted = [{ ...segments[0], coordinates: [...segments[0].coordinates] }];

    const remaining = segments.slice(1).map(seg => ({
        ...seg,
        coordinates: [...seg.coordinates]
    }));

    while (remaining.length > 0) {
        const lastSortedSegment = sorted[sorted.length - 1];
        const tailPoint = lastSortedSegment.coordinates[lastSortedSegment.coordinates.length - 1];

        let bestMatchIndex = 0;
        let bestDistance = Infinity;
        let needsReversal = false;

        remaining.forEach((seg, index) => {
            const headDist = getDistance(tailPoint, seg.coordinates[0]);
            const tailDist = getDistance(tailPoint, seg.coordinates[seg.coordinates.length - 1]);

            if (headDist < bestDistance) {
                bestDistance = headDist;
                bestMatchIndex = index;
                needsReversal = false;
            }

            // Teoria ta: capăt cu capăt
            if (tailDist < bestDistance) {
                bestDistance = tailDist;
                bestMatchIndex = index;
                needsReversal = true;
            }
        });

        const nextSegment = remaining.splice(bestMatchIndex, 1)[0];

        if (needsReversal) {
            nextSegment.coordinates.reverse();
        }

        sorted.push(nextSegment);
    }

    return sorted;
}