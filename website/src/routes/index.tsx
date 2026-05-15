import { createFileRoute, useNavigate, stripSearchParams } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { pb, type Project, type Hackathon } from "@/lib/pb";
import { ProjectCard } from "@/components/devinspo/ProjectCard";
import {
  Search,
  Moon,
  Sun,
  Trophy,
  Heart,
  MessageCircle,
  SlidersHorizontal,
  X,
  Loader2,
  Tag as TagIcon,
} from "lucide-react";
import { BulbIcon } from "@/components/devinspo/BulbIcon";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

const SORT_VALUES = [
  "-like_count",
  "-comment_count",
  "-hackathon.date",
  "hackathon.date",
  "name",
  "score",
] as const;
type SortKey = (typeof SORT_VALUES)[number];

const SCOPE_VALUES = [
  "all",
  "name",
  "tagline",
  "tags",
  "hackathon",
  "winner_category",
] as const;
type Scope = (typeof SCOPE_VALUES)[number];

const SCOPES: { id: Scope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "name", label: "Name" },
  { id: "tagline", label: "Tagline" },
  { id: "tags", label: "Tags" },
  { id: "hackathon", label: "Hackathon" },
  { id: "winner_category", label: "Award" },
];

const CURRENT_YEAR = new Date().getFullYear();

const searchDefaults = {
  q: "",
  scope: "all" as Scope,
  sort: "-like_count" as SortKey,
  year: CURRENT_YEAR as number | null,
  winner: false,
  minLikes: 0,
  minComments: 0,
  tags: [] as string[],
  hackathonId: null as string | null,
};

const searchSchema = z.object({
  q: fallback(z.string(), searchDefaults.q).default(searchDefaults.q),
  scope: fallback(z.enum(SCOPE_VALUES), searchDefaults.scope).default(searchDefaults.scope),
  sort: fallback(z.enum(SORT_VALUES), searchDefaults.sort).default(searchDefaults.sort),
  year: fallback(z.number().nullable(), searchDefaults.year).default(searchDefaults.year),
  winner: fallback(z.boolean(), searchDefaults.winner).default(searchDefaults.winner),
  minLikes: fallback(z.number().min(0), searchDefaults.minLikes).default(searchDefaults.minLikes),
  minComments: fallback(z.number().min(0), searchDefaults.minComments).default(searchDefaults.minComments),
  tags: fallback(z.array(z.string()), searchDefaults.tags).default(searchDefaults.tags),
  hackathonId: fallback(z.string().nullable(), searchDefaults.hackathonId).default(searchDefaults.hackathonId),
});

export const Route = createFileRoute("/")({
  validateSearch: zodValidator(searchSchema),
  search: { middlewares: [stripSearchParams(searchDefaults)] },
  component: Index,
});

const PER_PAGE = 24;

function escape(s: string) {
  return s.trim().replace(/"/g, "");
}

function scopeFilter(scope: Scope, raw: string): string {
  const q = escape(raw);
  if (!q) return "";
  switch (scope) {
    case "all":
      return `(name ~ "${q}" || tagline ~ "${q}" || tags ~ "${q}" || winner_category ~ "${q}")`;
    case "name":
      return `name ~ "${q}"`;
    case "tagline":
      return `tagline ~ "${q}"`;
    case "tags":
      return `tags ~ "${q}"`;
    case "hackathon":
      return `hackathon.name ~ "${q}"`;
    case "winner_category":
      return `winner_category ~ "${q}"`;
  }
}

function Index() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const update = (patch: Partial<z.infer<typeof searchSchema>>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }) });

  const { q, scope, sort, year, winner, minLikes, minComments, tags, hackathonId } = search;

  // Local state for inputs that need debouncing or are typing-friendly
  const [qLocal, setQLocal] = useState(q);
  const [minLikesLocal, setMinLikesLocal] = useState(minLikes);
  const [minCommentsLocal, setMinCommentsLocal] = useState(minComments);
  const [tagInput, setTagInput] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // Sync local→URL with debounce
  useEffect(() => {
    const t = setTimeout(() => {
      if (qLocal !== q) update({ q: qLocal });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qLocal]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (minLikesLocal !== minLikes) update({ minLikes: minLikesLocal });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minLikesLocal]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (minCommentsLocal !== minComments) update({ minComments: minCommentsLocal });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minCommentsLocal]);

  // Sync URL→local on external nav (e.g. clear-all)
  useEffect(() => setQLocal(q), [q]);
  useEffect(() => setMinLikesLocal(minLikes), [minLikes]);
  useEffect(() => setMinCommentsLocal(minComments), [minComments]);

  // Theme
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof window === "undefined") return "light";
    const saved = localStorage.getItem("theme");
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("theme", theme);
  }, [theme]);

  // Keyboard shortcut: "/" focuses search, Esc blurs
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      const editable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (t && t.isContentEditable);
      if (e.key === "/" && !editable) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "Escape" && document.activeElement === searchRef.current) {
        searchRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Hackathon list for picker (depends on year)
  const hackathonsQuery = useQuery({
    queryKey: ["hackathons", year],
    queryFn: async () => {
      const filter = year ? `year = ${year}` : "";
      const res = await pb.collection("hackathons").getList<Hackathon>(1, 200, {
        filter: filter || undefined,
        sort: "-participant_count",
      });
      return res.items;
    },
    enabled: filtersOpen,
    staleTime: 60_000,
  });

  // PB filter
  const filter = useMemo(() => {
    const parts: string[] = [
      'name != ""',
      'tagline != ""',
      'photo != ""',
      'photo != "N/A"',
      'tags != null',
      'tags != "[]"',
    ];
    const sf = scopeFilter(scope, q);
    if (sf) parts.push(sf);
    if (winner) parts.push("winner = true");
    if (minLikes > 0) parts.push(`like_count >= ${minLikes}`);
    if (minComments > 0) parts.push(`comment_count >= ${minComments}`);
    if (hackathonId) {
      parts.push(`hackathon = "${escape(hackathonId)}"`);
    } else if (year) {
      parts.push(`hackathon.year = ${year}`);
    }
    for (const t of tags) {
      const e = escape(t);
      if (e) parts.push(`tags ~ "${e}"`);
    }
    return parts.join(" && ");
  }, [scope, q, winner, minLikes, minComments, year, hackathonId, tags]);

  // Server sort: client-side sorts ride on -like_count
  const serverSort = sort === "score" ? "-like_count" : sort;

  const query = useInfiniteQuery({
    queryKey: ["projects", filter, serverSort],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const res = await pb.collection("projects").getList<Project>(
        pageParam as number,
        PER_PAGE,
        {
          filter: filter || undefined,
          sort: serverSort,
          expand: "hackathon",
        },
      );
      return res;
    },
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
  });

  const items = useMemo(() => {
    const all = query.data?.pages.flatMap((p) => p.items) ?? [];
    if (sort === "score") {
      const scored = all.map((p) => {
        const pc = p.expand?.hackathon?.participant_count ?? 0;
        const s = pc > 0 ? (p.like_count ?? 0) / pc : -1;
        return { p, s };
      });
      scored.sort((a, b) => b.s - a.s);
      return scored.map((x) => x.p);
    }
    return all;
  }, [query.data, sort]);
  const totalItems = query.data?.pages[0]?.totalItems ?? 0;

  function clearAll() {
    update({
      winner: false,
      minLikes: 0,
      minComments: 0,
      year: null,
      hackathonId: null,
      tags: [],
    });
  }

  function toggleTag(t: string) {
    const clean = t.trim();
    if (!clean) return;
    if (tags.includes(clean)) update({ tags: tags.filter((x) => x !== clean) });
    else update({ tags: [...tags, clean] });
  }

  const activeFilters =
    (winner ? 1 : 0) +
    (minLikes > 0 ? 1 : 0) +
    (minComments > 0 ? 1 : 0) +
    (year ? 1 : 0) +
    (hackathonId ? 1 : 0) +
    tags.length;

  // Infinite scroll
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && query.hasNextPage && !query.isFetchingNextPage) {
          query.fetchNextPage();
        }
      },
      { rootMargin: "600px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [query]);

  const selectedHackathon = hackathonsQuery.data?.find((h) => h.id === hackathonId);

  const chips: { key: string; label: string; onClear: () => void }[] = [];
  if (winner) chips.push({ key: "winner", label: "Winners", onClear: () => update({ winner: false }) });
  if (minLikes > 0)
    chips.push({ key: "ml", label: `≥ ${minLikes} likes`, onClear: () => update({ minLikes: 0 }) });
  if (minComments > 0)
    chips.push({
      key: "mc",
      label: `≥ ${minComments} comments`,
      onClear: () => update({ minComments: 0 }),
    });
  if (hackathonId)
    chips.push({
      key: "hk",
      label: `Hackathon: ${selectedHackathon?.name ?? hackathonId}`,
      onClear: () => update({ hackathonId: null }),
    });
  else if (year)
    chips.push({ key: "yr", label: `Year ${year}`, onClear: () => update({ year: null }) });
  for (const t of tags)
    chips.push({ key: `t:${t}`, label: `#${t}`, onClear: () => toggleTag(t) });

  return (
    <div className="min-h-screen bg-background">
      <header className="relative">
        <button
          type="button"
          aria-label="Toggle theme"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          className="absolute right-4 top-4 inline-flex h-9 w-9 cursor-pointer items-center justify-center text-foreground transition-colors hover:text-primary"
        >
          {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </button>
        <div className="mx-auto flex max-w-3xl flex-col items-center justify-center gap-4 px-4 pb-6 pt-16 text-center sm:pt-24">
          <div className="flex items-center justify-center gap-4">
            <BulbIcon className="h-12 w-12 text-primary sm:h-16 sm:w-16" />
            <h1 className="text-5xl font-bold tracking-tight text-foreground sm:text-7xl">
              DevInspo
            </h1>
          </div>
          <p className="text-sm text-muted-foreground sm:text-base">
            Hackathon project inspiration.
          </p>

          {/* Search bar */}
          <div className="relative mt-4 w-full">
            <Search className="pointer-events-none absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={searchRef}
              value={qLocal}
              onChange={(e) => setQLocal(e.target.value)}
              placeholder="Search"
              className="h-14 w-full rounded-full border border-border bg-card text-base text-foreground shadow-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              style={{ paddingLeft: "3.25rem", paddingRight: "3.5rem" }}
            />
            {qLocal && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQLocal("")}
                className="absolute right-4 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Scope toggles */}
          <div className="flex w-full flex-wrap items-center justify-center gap-2">
            {SCOPES.map((s) => {
              const active = scope === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => update({ scope: s.id })}
                  className={
                    "inline-flex h-8 w-24 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors " +
                    (active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:bg-muted")
                  }
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Toolbar */}
      <section className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
              <SheetTrigger asChild>
                <button
                  type="button"
                  className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  Filters
                  {activeFilters > 0 && (
                    <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                      {activeFilters}
                    </span>
                  )}
                </button>
              </SheetTrigger>
              <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
                <SheetHeader>
                  <SheetTitle>Filters</SheetTitle>
                </SheetHeader>
                <div className="mt-6 space-y-6">
                  <button
                    type="button"
                    onClick={() => update({ winner: !winner })}
                    aria-pressed={winner}
                    className={
                      "flex w-full cursor-pointer items-center justify-between rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors " +
                      (winner
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-foreground hover:bg-muted")
                    }
                  >
                    <span className="flex items-center gap-2">
                      <Trophy className="h-4 w-4" />
                      Winners only
                    </span>
                    <span className="text-xs opacity-80">{winner ? "On" : "Off"}</span>
                  </button>

                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <Heart className="h-4 w-4" /> Min likes
                      </span>
                      <span className="text-sm tabular-nums text-foreground">{minLikesLocal}</span>
                    </div>
                    <Slider
                      value={[minLikesLocal]}
                      onValueChange={(v) => setMinLikesLocal(v[0] ?? 0)}
                      min={0}
                      max={500}
                      step={5}
                    />
                  </div>

                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <MessageCircle className="h-4 w-4" /> Min comments
                      </span>
                      <span className="text-sm tabular-nums text-foreground">
                        {minCommentsLocal}
                      </span>
                    </div>
                    <Slider
                      value={[minCommentsLocal]}
                      onValueChange={(v) => setMinCommentsLocal(v[0] ?? 0)}
                      min={0}
                      max={200}
                      step={1}
                    />
                  </div>

                  {/* Year */}
                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-sm font-medium text-foreground">Hackathon year</span>
                      <button
                        type="button"
                        onClick={() => update({ year: null, hackathonId: null })}
                        className="cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      >
                        Any year
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Decrease year"
                        onClick={() =>
                          update({
                            year: (year ?? new Date().getFullYear()) - 1,
                            hackathonId: null,
                          })
                        }
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-background text-foreground transition-colors hover:bg-muted"
                      >
                        −
                      </button>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={year ?? ""}
                        onChange={(e) => {
                          const v = e.target.value.replace(/[^0-9]/g, "");
                          update({ year: v === "" ? null : Number(v), hackathonId: null });
                        }}
                        placeholder="Any"
                        className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-center text-sm tabular-nums text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        aria-label="Increase year"
                        onClick={() =>
                          update({
                            year: (year ?? new Date().getFullYear()) + 1,
                            hackathonId: null,
                          })
                        }
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-background text-foreground transition-colors hover:bg-muted"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Hackathon picker */}
                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-sm font-medium text-foreground">Hackathon</span>
                      {hackathonId && (
                        <button
                          type="button"
                          onClick={() => update({ hackathonId: null })}
                          className="cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                        >
                          Any
                        </button>
                      )}
                    </div>
                    {!year ? (
                      <p className="text-xs text-muted-foreground">
                        Pick a year first to choose a specific hackathon.
                      </p>
                    ) : (
                      <Select
                        value={hackathonId ?? "__any__"}
                        onValueChange={(v) =>
                          update({ hackathonId: v === "__any__" ? null : v })
                        }
                      >
                        <SelectTrigger className="h-9 w-full cursor-pointer">
                          <SelectValue
                            placeholder={
                              hackathonsQuery.isLoading ? "Loading…" : "Any hackathon"
                            }
                          />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          <SelectItem value="__any__" className="cursor-pointer">
                            Any hackathon
                          </SelectItem>
                          {hackathonsQuery.data?.map((h) => (
                            <SelectItem
                              key={h.id}
                              value={h.id}
                              className="cursor-pointer"
                            >
                              {h.name}
                              {h.participant_count
                                ? ` · ${h.participant_count.toLocaleString()}`
                                : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>

                  {/* Tags */}
                  <div className="rounded-lg border border-border bg-card p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <TagIcon className="h-4 w-4" /> Tags
                      </span>
                      {tags.length > 0 && (
                        <button
                          type="button"
                          onClick={() => update({ tags: [] })}
                          className="cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const v = tagInput.trim();
                        if (v && !tags.includes(v)) update({ tags: [...tags, v] });
                        setTagInput("");
                      }}
                      className="flex gap-2"
                    >
                      <input
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        placeholder="Add tag"
                        className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                      <button
                        type="submit"
                        className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                      >
                        Add
                      </button>
                    </form>
                    {tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {tags.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => toggleTag(t)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/20"
                          >
                            #{t}
                            <X className="h-3 w-3" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={clearAll}
                      className="cursor-pointer text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      Clear all
                    </button>
                    <button
                      type="button"
                      onClick={() => setFiltersOpen(false)}
                      className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </SheetContent>
            </Sheet>

            <span className="hidden text-xs text-muted-foreground sm:inline">
              {query.isLoading
                ? "Loading…"
                : `${totalItems.toLocaleString()} project${totalItems === 1 ? "" : "s"}`}
            </span>
          </div>

          <Select value={sort} onValueChange={(v) => update({ sort: v as SortKey })}>
            <SelectTrigger className="h-9 w-[200px] cursor-pointer rounded-full border-border bg-card px-4 text-sm font-medium shadow-sm hover:bg-muted">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl border-border bg-card shadow-lg">
              <SelectItem value="-like_count" className="cursor-pointer rounded-lg">Most liked</SelectItem>
              
              <SelectItem value="score" className="cursor-pointer rounded-lg">Normalized score</SelectItem>
              <SelectItem value="-comment_count" className="cursor-pointer rounded-lg">Most comments</SelectItem>
              <SelectItem value="-hackathon.date" className="cursor-pointer rounded-lg">Newest</SelectItem>
              <SelectItem value="hackathon.date" className="cursor-pointer rounded-lg">Oldest</SelectItem>
              <SelectItem value="name" className="cursor-pointer rounded-lg">Name A–Z</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {chips.length > 0 && (
          <div className="mx-auto max-w-7xl px-4 pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {chips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={c.onClear}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {c.label}
                  <X className="h-3 w-3" />
                </button>
              ))}
              <button
                type="button"
                onClick={clearAll}
                className="ml-1 cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Clear all
              </button>
            </div>
          </div>
        )}
        {query.isError && (
          <div className="mx-auto max-w-7xl px-4 pb-2 text-xs text-destructive">
            {(query.error as Error).message}
          </div>
        )}
      </section>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {query.isLoading ? (
          <SkeletonGrid />
        ) : items.length === 0 ? (
          <div className="py-24 text-center text-muted-foreground">
            No projects match your filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((p) => (
              <ProjectCard
                key={p.id}
                p={p}
                activeTags={tags}
                onTagClick={toggleTag}
              />
            ))}
          </div>
        )}

        <div ref={sentinelRef} className="h-12" />
        {query.isFetchingNextPage && (
          <div className="flex justify-center py-6 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )}
        {!query.hasNextPage && items.length > 0 && (
          <div className="py-8 text-center text-xs text-muted-foreground">
            You've reached the end.
          </div>
        )}
      </main>
    </div>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="aspect-video animate-pulse bg-muted" />
          <div className="space-y-2 p-4">
            <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
