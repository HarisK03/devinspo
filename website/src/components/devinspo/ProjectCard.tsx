import type { Project } from "@/lib/pb";
import { Heart, MessageCircle, Trophy, ExternalLink, Sparkles } from "lucide-react";

export function ProjectCard({
  p,
  activeTags = [],
  onTagClick,
}: {
  p: Project;
  activeTags?: string[];
  onTagClick?: (tag: string) => void;
}) {
  const hack = p.expand?.hackathon;
  const participants = hack?.participant_count ?? 0;
  const score = participants > 0 ? (p.like_count ?? 0) / participants : null;
  return (
    <a
      href={p.url}
      target="_blank"
      rel="noreferrer"
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm transition-colors hover:border-primary"
    >
      <div className="relative aspect-video overflow-hidden bg-muted">
        {p.photo ? (
          <img
            src={p.photo}
            alt={p.name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground text-sm">
            No image
          </div>
        )}
        {p.winner && (
          <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground shadow">
            <Trophy className="h-3 w-3" /> Winner
          </div>
        )}
        <ExternalLink className="absolute right-2 top-2 h-4 w-4 text-foreground/70 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="line-clamp-1 font-semibold text-foreground">{p.name}</h3>
        <p className="line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>
        {p.tags && p.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-1">
            {p.tags.slice(0, 4).map((t) => {
              const active = activeTags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onTagClick?.(t);
                  }}
                  className={
                    "cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors " +
                    (active
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-secondary-foreground hover:bg-primary/15 hover:text-primary")
                  }
                >
                  {t}
                </button>
              );
            })}
          </div>
        )}
        <div className="mt-auto flex items-center gap-3 pt-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Heart className="h-3.5 w-3.5" /> {p.like_count ?? 0}
          </span>
          <span className="inline-flex items-center gap-1">
            <MessageCircle className="h-3.5 w-3.5" /> {p.comment_count ?? 0}
          </span>
          {score !== null && (
            <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
              <Sparkles className="h-3 w-3" />
              {score.toFixed(2)}
            </span>
          )}
        </div>
      </div>
    </a>
  );
}
