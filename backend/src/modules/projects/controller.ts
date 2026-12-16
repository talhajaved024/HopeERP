import type { RequestHandler } from "express";
import type { ProjectCreate, ProjectListQuery, ProjectUpdate } from "@hope/shared";
import { actorOf } from "../../middleware/actor";
import { input } from "../../middleware/validate";
import * as service from "./service";

type IdParams = { id: string };

export const list: RequestHandler = async (req, res) => {
  const { query } = input<unknown, ProjectListQuery>(req);
  res.json(await service.listProjects(query));
};

export const get: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json(await service.getProject(params.id));
};

export const funding: RequestHandler = async (req, res) => {
  const { params } = input<unknown, unknown, IdParams>(req);
  res.json(await service.getFunding(params.id));
};

export const create: RequestHandler = async (req, res) => {
  const { body } = input<ProjectCreate>(req);
  res.status(201).json(await service.createProject(body, actorOf(req)));
};

export const update: RequestHandler = async (req, res) => {
  const { body, params } = input<ProjectUpdate, unknown, IdParams>(req);
  res.json(await service.updateProject(params.id, body, actorOf(req)));
};
