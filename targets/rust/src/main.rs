//! Serves the benchmark's workflows on the World that `WORLD` names.

mod workflows;

use std::env;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use axum::extract::Json;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Router, serve};
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use workflow::worlds::local::{self, LocalWorld};
use workflow::worlds::postgres::{self, PostgresWorld};
use workflow::{Error, Registry, get_run, resume_hook, set_world};

use workflows::Input;

type Response<T> = Result<Json<T>, (StatusCode, String)>;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = open_world()
        .await?
        .route("/start", post(start))
        .route("/resume", post(resume))
        .route("/result", post(result))
        .route("/cpu", post(cpu));
    let listener = TcpListener::bind(format!("127.0.0.1:{}", env::var("PORT")?)).await?;
    println!("ready");
    serve(listener, app).await?;
    Ok(())
}

/// Opens the World and returns the routes it is served on.
async fn open_world() -> Result<Router, Box<dyn std::error::Error>> {
    if env::var("WORLD").as_deref() == Ok("local") {
        let executor = Some(Arc::new(Registry::registered()) as _);
        set_world(LocalWorld::open(local::Config {
            executor,
            ..local::Config::default()
        })?);
        return Ok(Router::new());
    }
    // Without an executor, the queue's workers post deliveries to the base URL.
    let is_queue = env::var("ROLE").as_deref() == Ok("queue");
    let executor = (!is_queue).then(|| Arc::new(Registry::registered()) as _);
    let world = PostgresWorld::open(postgres::Config {
        executor,
        ..postgres::Config::default()
    })
    .await?;
    set_world(world.clone());
    Ok(postgres::handler(world, Registry::registered()))
}

#[derive(Deserialize)]
struct Start {
    workflow: String,
    inputs: Vec<Input>,
    concurrency: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Started {
    id: String,
    at: f64,
    start_ms: f64,
}

async fn start(Json(body): Json<Start>) -> Response<Vec<Started>> {
    let concurrency = body.concurrency;
    let body = Arc::new(body);
    let next = Arc::new(AtomicUsize::new(0));
    let workers: Vec<_> = (0..concurrency)
        .map(|_| {
            let (body, next) = (body.clone(), next.clone());
            tokio::spawn(async move {
                let mut runs = Vec::new();
                while let Some(input) = body.inputs.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let (at, started) = (epoch_ms(), Instant::now());
                    let id = start_run(&body.workflow, input.clone()).await?;
                    let start_ms = started.elapsed().as_secs_f64() * 1e3;
                    runs.push(Started { id, at, start_ms });
                }
                Ok::<_, Error>(runs)
            })
        })
        .collect();
    let mut runs = Vec::new();
    for worker in workers {
        runs.extend(worker.await.map_err(fail)?.map_err(fail)?);
    }
    Ok(Json(runs))
}

async fn start_run(name: &str, input: Input) -> Result<String, Error> {
    let run = match name {
        "sequential" => workflows::sequential.start(input).await?,
        "fanout" => workflows::fanout.start(input).await?,
        "resume" => workflows::resume.start(input).await?,
        "payload" => workflows::payload.start(input).await?,
        _ => return Err(Error::new(format!("unknown workflow {name}"))),
    };
    Ok(run.run_id().to_owned())
}

#[derive(Deserialize)]
struct Resume {
    token: String,
    value: u64,
}

#[derive(Serialize)]
struct Resumed {
    at: f64,
}

async fn resume(Json(body): Json<Resume>) -> Response<Resumed> {
    let at = epoch_ms();
    resume_hook(&body.token, &body.value).await.map_err(fail)?;
    Ok(Json(Resumed { at }))
}

#[derive(Deserialize)]
struct RunId {
    id: String,
}

async fn result(Json(body): Json<RunId>) -> Response<u64> {
    let run = get_run::<u64>(body.id).map_err(fail)?;
    Ok(Json(run.return_value().await.map_err(fail)?))
}

async fn cpu() -> Json<f64> {
    // SAFETY: rusage is plain data, and getrusage fills the one it is given.
    let usage = unsafe {
        let mut usage: libc::rusage = std::mem::zeroed();
        libc::getrusage(libc::RUSAGE_SELF, &mut usage);
        usage
    };
    let ms = |time: libc::timeval| time.tv_sec as f64 * 1e3 + time.tv_usec as f64 / 1e3;
    Json(ms(usage.ru_utime) + ms(usage.ru_stime))
}

fn epoch_ms() -> f64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    now.unwrap_or_default().as_secs_f64() * 1e3
}

fn fail(error: impl std::fmt::Display) -> (StatusCode, String) {
    eprintln!("{error}");
    (StatusCode::INTERNAL_SERVER_ERROR, error.to_string())
}
