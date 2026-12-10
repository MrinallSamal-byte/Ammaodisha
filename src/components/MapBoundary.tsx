import { Component, type ReactNode } from "react";
import { t } from "../services/i18n";

/**
 * The map is a lazy chunk. If it cannot be downloaded (offline, or replaced by a
 * new deploy) only the map area should fail, not the whole app.
 */
export class MapBoundary extends Component<
  { children: ReactNode; onOpenList: () => void; onFailed?: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFailed?.();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="map-shell map-loading-shell" role="alert">
        <div className="map-loading-pill">
          {t("map.loadFailed")}
          <button type="button" onClick={() => window.location.reload()}>{t("action.retry")}</button>
          <button type="button" onClick={this.props.onOpenList}>{t("action.openList")}</button>
        </div>
      </div>
    );
  }
}
