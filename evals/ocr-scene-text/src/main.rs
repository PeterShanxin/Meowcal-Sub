use std::io::BufRead;
use serde_json::{json,Value};
#[derive(Clone, Copy, Debug)]
pub struct LineBox {pub x:f32,pub y:f32,pub width:f32,pub height:f32}
impl LineBox {pub fn middle_y(&self)->f32{self.y+self.height/2.}}
#[path="../../../src-tauri/src/ocr/band_geometry.rs"]mod band_geometry;
#[path="../../../src-tauri/src/ocr/text_cleanup.rs"]mod text_cleanup;
#[path="../../../src-tauri/src/translation_eligibility.rs"]mod translation_eligibility;
#[path="../../../src-tauri/src/ocr_gate.rs"]mod ocr_gate;
#[path="../../../src-tauri/src/ocr_corruption.rs"]mod ocr_corruption;
mod llm {
  pub mod text_utils {include!("../../../src-tauri/src/llm/text_utils.rs");}
  use text_utils::is_cjk_compactable_char;
  include!(concat!(env!("OUT_DIR"), "/app_text_eligibility.rs"));
}
#[path="../../../src-tauri/src/ocr/band_verdict.rs"]mod band_verdict;
#[path="../../../src-tauri/src/ocr/band_cue.rs"]mod band_cue;
#[path="../../../src-tauri/src/ocr/band_window.rs"]mod band_window;
#[path="../../../src-tauri/src/ocr/banding.rs"]mod banding;
#[path="../../../src-tauri/src/ocr/band_tracker.rs"]mod band_tracker;

fn n(v:&Value,k:&str)->f32{v[k].as_f64().unwrap() as f32}
fn main(){
  use band_tracker::BandTracker;
  let mut tracks: std::collections::HashMap<String,BandTracker>=Default::default();
  for line in std::io::stdin().lock().lines(){
    let mut q:Value=serde_json::from_str(&line.unwrap()).unwrap();
    let scene=q["scene_id"].as_str().unwrap().to_owned();
    let at=q["t_ms"].as_u64().unwrap();
    let mut outputs=Vec::new();
    for view in ["wide","tight"]{
      let o=&q["obs"][view];
      let r=&o["result"];
      let w=n(o,"w");
      let ts:Vec<String>=r["lines"].as_array().unwrap().iter().map(|s|s.as_str().unwrap().to_owned()).collect();
      let boxes:Vec<_>=r["boxes"].as_array().unwrap().iter().map(|b|LineBox{x:n(b,"x"),y:n(b,"y"),width:n(b,"width"),height:n(b,"height")}).collect();
      assert_eq!(ts.len(),boxes.len());
      let track=tracks.entry(format!("{scene}/{view}")).or_insert_with(||BandTracker::new(w,250));
      let ts:Vec<String>=ts.iter().map(|s|text_cleanup::clean_line(s)).collect();
      let tolerance=band_geometry::tolerance(&boxes);
      let available:Vec<usize>=(0..ts.len()).filter(|idx|{
        let area=boxes[*idx];
        !ts[*idx].is_empty() && !boxes.iter().enumerate().any(|(j,other)|{
          !ts[j].is_empty() && (other.middle_y()-area.middle_y()).abs() <= tolerance && area.height < MIN_SUBTITLE_LINE_HEIGHT * other.height
        })
      }).collect();
      let b=track.observe(&available.iter().map(|&i|ts[i].clone()).collect::<Vec<_>>(),&available.iter().map(|&i|boxes[i]).collect::<Vec<_>>(),at);
      let mut admitted:Vec<usize>=b.included.iter().flat_map(|g|g.lines.iter().map(|&i|available[i])).collect();
      let input=text_cleanup::trim_edge_noise(&admitted.iter().map(|&i|ts[i].as_str()).collect::<Vec<_>>().join(" "));
      if ocr_gate::classify(&input,2,translation_eligibility::Eligibility::SubtitleLike).is_some(){admitted.clear();}
      outputs.push((view,json!(admitted)));
    }
    for (view,v) in outputs {q["obs"][view]["admitted"]=v;}
    println!("{}",q);
  }
}

const MIN_SUBTITLE_LINE_HEIGHT: f32 = 0.6;
