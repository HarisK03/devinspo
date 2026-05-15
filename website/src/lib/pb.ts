import PocketBase from "pocketbase";

export const pb = new PocketBase("https://devinspo.pockethost.io");
pb.autoCancellation(false);

export type Hackathon = {
  id: string;
  slug: string;
  name: string;
  url: string;
  date: string;
  year: number;
  participant_count: number;
  tags: string[] | null;
};

export type Project = {
  id: string;
  project_key: string;
  slug: string;
  name: string;
  tagline: string;
  photo: string;
  url: string;
  like_count: number;
  comment_count: number;
  winner: boolean;
  winner_category: string;
  winner_categories: string[] | null;
  tags: string[] | null;
  members_json: unknown;
  hackathon: string;
  expand?: { hackathon?: Hackathon };
};