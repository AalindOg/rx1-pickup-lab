// Nonparametric regression. Only the proposed absolute cloth angle enters at inference.
export function predict(rows,angle){
 const weighted=rows.map(([a,h])=>{const gap=Math.abs(a-angle);const d=Math.min(gap,180-gap);return [Math.exp(-0.5*(d/6)**2),h]});
 return weighted.reduce((s,[w,h])=>s+w*h,0)/weighted.reduce((s,[w])=>s+w,0);
}
