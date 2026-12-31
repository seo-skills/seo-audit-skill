/**
 * What a chart is when it has nothing to draw. "None" is an answer; "not
 * measured" is a dashed box and what would measure it, never a 0.
 *
 *   <Nothing>No redirects in this audit.</Nothing>
 *   <NotMeasured>Speed was not measured. <Link to={…}>Audit again with a browser</Link></NotMeasured>
 */

import type { ReactNode } from 'react';
import './charts.css';

export const Nothing = ({ children = 'None in this audit.' }: { children?: ReactNode }) => <p className="chart-empty">{children}</p>;

export const NotMeasured = ({ children }: { children: ReactNode }) => (
  <div className="chart-empty">
    <span aria-hidden="true" className="chart-unknown block h-5 mb-2.5" />
    <p>{children}</p>
  </div>
);
