use serde::{Deserialize, Serialize};
use workflow::{Error, HookOptions, create_hook_with, future, step, workflow};

#[derive(Clone, Serialize, Deserialize)]
pub struct Input {
    pub n: u64,
    pub size: u64,
    pub token: String,
}

#[derive(Serialize, Deserialize)]
struct Item {
    id: u64,
    name: String,
    price: f64,
    tags: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct Doc {
    revision: u64,
    items: Vec<Item>,
}

#[workflow]
pub async fn sequential(input: Input) -> Result<u64, Error> {
    run_steps(input.n).await
}

#[workflow]
pub async fn fanout(input: Input) -> Result<u64, Error> {
    let results = future::try_join_all((0..input.n).map(noop)).await?;
    Ok(results.into_iter().sum())
}

#[workflow]
pub async fn resume(input: Input) -> Result<u64, Error> {
    let mut hook = create_hook_with::<u64>(HookOptions::new().token(input.token));
    let sum = run_steps(input.n).await?;
    Ok(sum + hook.next().await?)
}

#[workflow]
pub async fn payload(input: Input) -> Result<u64, Error> {
    let mut doc = make_doc(input.size).await?;
    for _ in 0..input.n {
        doc = revise(doc).await?;
    }
    Ok(doc.revision * 1_000_000 + doc.items.len() as u64)
}

async fn run_steps(n: u64) -> Result<u64, Error> {
    let mut sum = 0;
    for i in 0..n {
        sum += noop(i).await?;
    }
    Ok(sum)
}

#[step]
async fn noop(i: u64) -> Result<u64, Error> {
    Ok(i)
}

#[step]
async fn make_doc(size: u64) -> Result<Doc, Error> {
    let items = (0..size)
        .map(|id| Item {
            id,
            name: format!("Item number {id}"),
            price: id as f64 + 0.5,
            tags: vec!["alpha".into(), "beta".into(), format!("tag-{id}")],
        })
        .collect();
    Ok(Doc { revision: 0, items })
}

#[step]
async fn revise(doc: Doc) -> Result<Doc, Error> {
    Ok(Doc {
        revision: doc.revision + 1,
        ..doc
    })
}
